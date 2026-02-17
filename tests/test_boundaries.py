import numpy as np

from analyzer.similarity import cosine_similarity_matrix, detect_boundaries, novelty_from_ssm


def test_novelty_peak_near_step_change_and_prominence_controls_count():
    a = np.array([1.0, 0.0], dtype=np.float32)
    b = np.array([0.0, 1.0], dtype=np.float32)
    emb = np.vstack([np.tile(a, (40, 1)), np.tile(b, (40, 1))])

    ssm = cosine_similarity_matrix(emb)
    novelty = novelty_from_ssm(ssm, kernel_size_frames=32)

    peaks_low = detect_boundaries(novelty, hop_sec=0.25, peak_prominence=0.05, peak_min_distance_sec=2.0)
    peaks_high = detect_boundaries(novelty, hop_sec=0.25, peak_prominence=0.3, peak_min_distance_sec=2.0)

    assert len(peaks_low) >= len(peaks_high)
    assert np.any(np.abs(peaks_low - 40) <= 8)
