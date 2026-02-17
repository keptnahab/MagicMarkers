import numpy as np

from analyzer.segment import merge_short_segments


def test_short_segment_merges_with_more_similar_neighbor():
    segments = [
        {"start": 0.0, "end": 10.0},
        {"start": 10.0, "end": 12.0},
        {"start": 12.0, "end": 24.0},
    ]

    frame_times = np.array([5.0, 11.0, 18.0], dtype=np.float32)
    embeddings = np.array(
        [
            [1.0, 0.0],
            [0.95, 0.05],
            [0.0, 1.0],
        ],
        dtype=np.float32,
    )

    merged = merge_short_segments(segments, embeddings, frame_times, min_segment_sec=4.0)

    assert len(merged) == 2
    assert merged[0]["start"] == 0.0
    assert merged[0]["end"] == 12.0
