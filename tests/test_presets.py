from analyzer.presets import resolve_params


def test_preset_resolution_override_hop_keeps_defaults():
    final_params = resolve_params("pop_edm", {"hop_sec": 0.4})
    assert final_params["hop_sec"] == 0.4
    assert final_params["window_sec"] == 2.5
    assert final_params["novelty_weights"]["w_ssm"] == 0.75
    assert final_params["novelty_weights"]["w_energy"] == 0.25
