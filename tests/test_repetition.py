import numpy as np

from analyzer.labeling import group_repeated_segments


def test_synthetic_aba_repetition_grouping():
    a = np.array([1.0, 0.0, 0.0], dtype=np.float32)
    b = np.array([0.0, 1.0, 0.0], dtype=np.float32)
    seg_embeds = np.stack([a, b, a], axis=0)

    groups = group_repeated_segments(seg_embeds, threshold=0.84)

    assert any(set(g) == {0, 2} for g in groups)
