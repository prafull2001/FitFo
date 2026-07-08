"""Bucket fingerprint contract: same shape -> same bucket, regardless of client_id."""

from app.bucketing import bucket_fingerprint, group_by_bucket


def test_fingerprint_ignores_client_identity():
    fp1 = bucket_fingerprint(calories=2200, protein_g=160, restrictions=[], health_conditions=[], slots=["breakfast", "lunch", "dinner"])
    fp2 = bucket_fingerprint(calories=2200, protein_g=160, restrictions=[], health_conditions=[], slots=["breakfast", "lunch", "dinner"])
    assert fp1 == fp2


def test_fingerprint_rounds_calories_and_protein():
    # 2210 rounds to the same 50-wide bucket as 2200; 161 rounds to same 10-wide bucket as 160.
    fp1 = bucket_fingerprint(calories=2200, protein_g=160, restrictions=[], health_conditions=[], slots=["lunch"])
    fp2 = bucket_fingerprint(calories=2210, protein_g=161, restrictions=[], health_conditions=[], slots=["lunch"])
    assert fp1 == fp2


def test_fingerprint_distinguishes_far_apart_calories():
    fp1 = bucket_fingerprint(calories=1800, protein_g=160, restrictions=[], health_conditions=[], slots=["lunch"])
    fp2 = bucket_fingerprint(calories=2600, protein_g=160, restrictions=[], health_conditions=[], slots=["lunch"])
    assert fp1 != fp2


def test_fingerprint_restriction_order_independent():
    fp1 = bucket_fingerprint(calories=2000, protein_g=150, restrictions=["nuts", "dairy_free"], health_conditions=[], slots=["dinner"])
    fp2 = bucket_fingerprint(calories=2000, protein_g=150, restrictions=["dairy_free", "nuts"], health_conditions=[], slots=["dinner"])
    assert fp1 == fp2


def test_fingerprint_distinguishes_restrictions():
    fp1 = bucket_fingerprint(calories=2000, protein_g=150, restrictions=["vegan"], health_conditions=[], slots=["dinner"])
    fp2 = bucket_fingerprint(calories=2000, protein_g=150, restrictions=[], health_conditions=[], slots=["dinner"])
    assert fp1 != fp2


def test_fingerprint_slot_order_independent_but_count_matters():
    fp1 = bucket_fingerprint(calories=2000, protein_g=150, restrictions=[], health_conditions=[], slots=["dinner", "breakfast"])
    fp2 = bucket_fingerprint(calories=2000, protein_g=150, restrictions=[], health_conditions=[], slots=["breakfast", "dinner"])
    fp3 = bucket_fingerprint(calories=2000, protein_g=150, restrictions=[], health_conditions=[], slots=["breakfast", "dinner", "snack"])
    assert fp1 == fp2
    assert fp1 != fp3


def test_group_by_bucket_preserves_order_and_groups():
    items = [
        {"fingerprint": "a", "id": 1},
        {"fingerprint": "b", "id": 2},
        {"fingerprint": "a", "id": 3},
    ]
    grouped = group_by_bucket(items)
    assert list(grouped.keys()) == ["a", "b"]
    assert [i["id"] for i in grouped["a"]] == [1, 3]
    assert [i["id"] for i in grouped["b"]] == [2]
