import { redirect } from "next/navigation";

/** Alias — the app's Settings button links here; the real page is singular. */
export default function ExerciseSuggestionsAlias() {
  redirect("/exercise-suggestion");
}
