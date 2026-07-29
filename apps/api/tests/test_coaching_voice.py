from __future__ import annotations

import contextlib
import unittest
from unittest.mock import patch

from app.services import (
    coaching_chat,
    coaching_chat_media,
    coaching_chat_store,
    coaching_coach_voice,
    elevenlabs_voice,
)
from tests.coaching_fakes import FakeSupabase


def _db(messages=None):
    return FakeSupabase(
        {
            "coaching_coaches": [
                {
                    "id": "coach-1",
                    "name": "Arjun Kulkarni",
                    "brand_name": "TNF",
                    "email": "a@b.com",
                    "voice_clone_id": "voice-abc",
                    "voice_clone_name": "Arjun Kulkarni (FitFo)",
                    "voice_clone_created_at": "2026-07-28T00:00:00Z",
                    "voice_clone_needs_verification": False,
                }
            ],
            "coaching_clients": [
                {
                    "id": "client-1",
                    "coach_id": "coach-1",
                    "profile_id": "prof-1",
                    "name": "Rohan",
                    "email": "r@b.com",
                },
                {
                    "id": "client-2",
                    "coach_id": "coach-1",
                    "profile_id": "prof-2",
                    "name": "Sam",
                    "email": "s@b.com",
                },
            ],
            "coaching_chat_rooms": [],
            "coaching_chat_messages": messages or [],
            "coaching_chat_message_likes": [],
            "coaching_chat_thread_reads": [],
            "coaching_chat_member_mutes": [],
            "coaching_messages": [],
        }
    )


@contextlib.contextmanager
def _wired(db):
    with patch(
        "app.services.coaching_chat.get_coaching_supabase", return_value=db
    ), patch(
        "app.services.coaching_chat_store.get_coaching_supabase", return_value=db
    ), patch(
        "app.services.coaching_coach_voice.get_coaching_supabase", return_value=db
    ), patch(
        "app.services.coaching_chat_notifications.notify_new_chat_message"
    ), patch(
        "app.services.coaching_chat_store.upload_chat_media",
        return_value="https://cdn.test/voice-message.mp3",
    ):
        yield


class ChatAudioMediaTests(unittest.TestCase):
    """Voice notes have to survive the same validation photos/videos do."""

    def test_mp3_is_accepted_as_chat_media(self):
        content_type, filename, is_video = coaching_chat_media.validate_chat_media(
            b"fake-audio",
            content_type="audio/mpeg",
            filename="voice-message.mp3",
        )
        self.assertEqual(content_type, "audio/mpeg")
        self.assertEqual(filename, "voice-message.mp3")
        self.assertFalse(is_video)

    def test_audio_content_type_aliases_normalize(self):
        self.assertEqual(
            coaching_chat_media.normalize_chat_media_content_type("audio/mp3"),
            "audio/mpeg",
        )
        self.assertEqual(
            coaching_chat_media.normalize_chat_media_content_type("audio/x-m4a"),
            "audio/m4a",
        )
        self.assertTrue(coaching_chat_media.is_audio_content_type("audio/wav"))
        self.assertFalse(coaching_chat_media.is_audio_content_type("image/png"))

    def test_audio_extension_inferred_when_content_type_missing(self):
        content_type, _filename, is_video = coaching_chat_media.validate_chat_media(
            b"fake-audio", content_type=None, filename="note.m4a"
        )
        self.assertEqual(content_type, "audio/m4a")
        self.assertFalse(is_video)

    def test_oversized_audio_is_rejected(self):
        too_big = b"0" * (coaching_chat_media.CHAT_MEDIA_MAX_AUDIO_BYTES + 1)
        with self.assertRaises(ValueError) as ctx:
            coaching_chat_media.validate_chat_media(
                too_big, content_type="audio/mpeg", filename="big.mp3"
            )
        self.assertEqual(str(ctx.exception), "media_too_large")

    def test_audio_rows_format_as_audio_messages(self):
        rows = [
            {
                "id": "m1",
                "coach_id": "coach-1",
                "chat_kind": "direct",
                "client_id": "client-1",
                "sender_is_coach": True,
                "content": "Nice work this week",
                "media_url": "https://cdn.test/voice-message.mp3",
                "media_type": "audio/mpeg",
                "media_filename": "voice-message.mp3",
                "created_at": "2026-07-28T00:00:00Z",
            }
        ]
        with patch(
            "app.services.coaching_chat_store.coach_display_names",
            return_value={"coach-1": "Arjun"},
        ), patch(
            "app.services.coaching_chat_store.client_display_names", return_value={}
        ):
            formatted = coaching_chat_store.to_chat_messages(rows, coach_id="coach-1")
        self.assertEqual(formatted[0]["message_type"], "audio")
        self.assertEqual(
            formatted[0]["attachments"][0]["content_type"], "audio/mpeg"
        )

        payload = coaching_chat.format_chat_message(formatted[0])
        self.assertEqual(payload["message_type"], "audio")


class VoiceMessageSendTests(unittest.TestCase):
    def test_direct_voice_message_is_stored_as_audio(self):
        db = _db()
        with _wired(db):
            message = coaching_chat.send_direct_voice_message_for_coach(
                "coach-1",
                "client-1",
                media_url="https://cdn.test/voice-message.mp3",
                content="Great session today",
            )
        self.assertEqual(message["message_type"], "audio")
        self.assertEqual(message["content"], "Great session today")

        row = db.tables["coaching_chat_messages"][0]
        self.assertEqual(row["media_type"], "audio/mpeg")
        self.assertEqual(row["chat_kind"], "direct")
        self.assertEqual(row["client_id"], "client-1")
        self.assertTrue(row["sender_is_coach"])

    def test_direct_voice_message_rejects_foreign_client(self):
        db = _db()
        with _wired(db):
            with self.assertRaises(PermissionError):
                coaching_chat.send_direct_voice_message_for_coach(
                    "coach-1",
                    "client-not-mine",
                    media_url="https://cdn.test/voice-message.mp3",
                    content="hi",
                )

    def test_blast_synthesizes_once_and_fans_out(self):
        db = _db()
        with _wired(db), patch(
            "app.services.elevenlabs_voice.synthesize_speech", return_value=b"mp3"
        ) as synth:
            result = coaching_coach_voice.send_voice_message_to_clients(
                "coach-1", ["client-1", "client-2", "client-1"], text="Check in please"
            )

        # Deduped recipients, and one synthesis for the whole blast.
        self.assertEqual(synth.call_count, 1)
        self.assertEqual(result["sent_count"], 2)
        self.assertEqual(result["failed_client_ids"], [])
        self.assertEqual(len(db.tables["coaching_chat_messages"]), 2)

    def test_blast_reports_partial_failures(self):
        db = _db()
        real_send = coaching_chat.send_direct_voice_message_for_coach

        def flaky(coach_id, client_id, **kwargs):
            if client_id == "client-2":
                raise RuntimeError("thread exploded")
            return real_send(coach_id, client_id, **kwargs)

        with _wired(db), patch(
            "app.services.elevenlabs_voice.synthesize_speech", return_value=b"mp3"
        ), patch(
            "app.services.coaching_chat.send_direct_voice_message_for_coach",
            side_effect=flaky,
        ):
            result = coaching_coach_voice.send_voice_message_to_clients(
                "coach-1", ["client-1", "client-2"], text="Check in please"
            )

        self.assertEqual(result["sent_count"], 1)
        self.assertEqual(result["failed_client_ids"], ["client-2"])

    def test_send_without_a_clone_raises(self):
        db = _db()
        db.tables["coaching_coaches"][0]["voice_clone_id"] = None
        with _wired(db):
            with self.assertRaises(ValueError) as ctx:
                coaching_coach_voice.send_voice_message_to_clients(
                    "coach-1", ["client-1"], text="hello"
                )
        self.assertEqual(str(ctx.exception), "no_voice_clone")


class VoiceCloneLifecycleTests(unittest.TestCase):
    def test_status_reports_existing_clone(self):
        db = _db()
        with _wired(db), patch(
            "app.services.elevenlabs_voice.is_configured", return_value=True
        ):
            status = coaching_coach_voice.voice_status("coach-1")
        self.assertTrue(status["configured"])
        self.assertTrue(status["has_voice"])
        self.assertEqual(status["voice_name"], "Arjun Kulkarni (FitFo)")
        self.assertFalse(status["needs_verification"])

    def test_create_clone_saves_id_and_removes_previous(self):
        db = _db()
        with _wired(db), patch(
            "app.services.elevenlabs_voice.create_voice_clone",
            return_value={"voice_id": "voice-new", "requires_verification": False},
        ), patch(
            "app.services.elevenlabs_voice.delete_voice", return_value=True
        ) as delete_voice, patch(
            "app.services.elevenlabs_voice.is_configured", return_value=True
        ):
            status = coaching_coach_voice.create_clone(
                "coach-1", samples=[(b"audio", "a.m4a", "audio/m4a")]
            )

        self.assertTrue(status["has_voice"])
        self.assertEqual(db.tables["coaching_coaches"][0]["voice_clone_id"], "voice-new")
        # The superseded clone is cleaned up at ElevenLabs.
        delete_voice.assert_called_once_with("voice-abc")

    def test_missing_migration_reports_unconfigured_instead_of_raising(self):
        """A deploy landing before sql/209 runs must not 500 the profile panel."""

        class BrokenTable:
            def select(self, *_a, **_k):
                return self

            def eq(self, *_a, **_k):
                return self

            def limit(self, *_a, **_k):
                return self

            def execute(self):
                raise RuntimeError(
                    'column coaching_coaches.voice_clone_id does not exist (42703)'
                )

        class BrokenDb:
            def table(self, _name):
                return BrokenTable()

        with patch(
            "app.services.coaching_coach_voice.get_coaching_supabase",
            return_value=BrokenDb(),
        ), patch("app.services.elevenlabs_voice.is_configured", return_value=True), patch(
            "app.services.coaching_coach_voice._VOICE_COLUMNS_MISSING", False
        ):
            status = coaching_coach_voice.voice_status("coach-1")

        self.assertFalse(status["configured"])
        self.assertTrue(status["provider_configured"])
        self.assertFalse(status["schema_ready"])
        self.assertFalse(status["has_voice"])
        # Reset the module flag so later tests still see a healthy schema.
        coaching_coach_voice._VOICE_COLUMNS_MISSING = False

    def test_delete_clears_local_pointer_even_if_provider_fails(self):
        db = _db()
        with _wired(db), patch(
            "app.services.elevenlabs_voice.delete_voice",
            side_effect=elevenlabs_voice.ElevenLabsError("boom"),
        ), patch("app.services.elevenlabs_voice.is_configured", return_value=True):
            status = coaching_coach_voice.delete_clone("coach-1")

        self.assertFalse(status["has_voice"])
        self.assertIsNone(db.tables["coaching_coaches"][0]["voice_clone_id"])


class SampleValidationTests(unittest.TestCase):
    def test_rejects_empty_and_oversized_sets(self):
        with self.assertRaises(ValueError) as ctx:
            elevenlabs_voice.validate_samples([])
        self.assertEqual(str(ctx.exception), "no_samples")

        too_many = [(b"a", f"{i}.m4a", "audio/m4a") for i in range(6)]
        with self.assertRaises(ValueError) as ctx:
            elevenlabs_voice.validate_samples(too_many)
        self.assertEqual(str(ctx.exception), "too_many_samples")

    def test_rejects_unsupported_sample_type(self):
        with self.assertRaises(ValueError) as ctx:
            elevenlabs_voice.validate_samples([(b"a", "note.txt", "text/plain")])
        self.assertEqual(str(ctx.exception), "unsupported_sample_type")

    def test_infers_type_from_filename_and_names_unnamed_clips(self):
        samples = elevenlabs_voice.validate_samples([(b"a", "clip.wav", None)])
        self.assertEqual(samples[0][2], "audio/wav")

        unnamed = elevenlabs_voice.validate_samples([(b"a", None, "audio/m4a")])
        self.assertEqual(unnamed[0][1], "sample-1.m4a")

    def test_total_size_cap_is_enforced(self):
        half = b"0" * (elevenlabs_voice.MAX_SAMPLE_BYTES)
        with self.assertRaises(ValueError) as ctx:
            elevenlabs_voice.validate_samples(
                [(half, f"{i}.m4a", "audio/m4a") for i in range(3)]
            )
        self.assertEqual(str(ctx.exception), "samples_too_large")


class SynthesisGuardTests(unittest.TestCase):
    def test_empty_and_overlong_text_rejected_before_calling_provider(self):
        with self.assertRaises(ValueError) as ctx:
            elevenlabs_voice.synthesize_speech("voice-abc", "   ")
        self.assertEqual(str(ctx.exception), "empty_text")

        long_text = "a" * (elevenlabs_voice.MAX_TTS_CHARS + 1)
        with self.assertRaises(ValueError) as ctx:
            elevenlabs_voice.synthesize_speech("voice-abc", long_text)
        self.assertEqual(str(ctx.exception), "text_too_long")


if __name__ == "__main__":
    unittest.main()
