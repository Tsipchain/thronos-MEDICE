from __future__ import annotations

from types import SimpleNamespace

import thronos_integration


def test_chain_status_does_not_return_rpc_url_or_wallet_details(monkeypatch):
    class FakeEth:
        chain_id = 1234
        block_number = 5678
        gas_price = 1_000_000_000

    class FakeWeb3:
        eth = FakeEth()

    info = thronos_integration.ThronomedICEChainInfo.__new__(
        thronos_integration.ThronomedICEChainInfo,
    )
    info.w3 = FakeWeb3()
    monkeypatch.setattr(
        thronos_integration.ThronomedICEChainInfo,
        "is_connected",
        property(lambda _self: True),
    )
    monkeypatch.setattr(thronos_integration, "_chain_info", info)

    response = thronos_integration.chain_status()

    assert response["node"] == {
        "connected": True,
        "chain_id": 1234,
        "latest_block": 5678,
        "gas_price_gwei": 1.0,
    }
    assert "service_wallet" not in response
    assert "rpc" not in response["node"]
    assert "balance_ether" not in response
