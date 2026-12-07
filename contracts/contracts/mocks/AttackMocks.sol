// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev TEST ONLY. A token that calls back into the recipient on every transfer
///      (like ERC-777 hooks) — the classic re-entrancy vector.
contract HookToken is ERC20 {
    constructor() ERC20("Hook Token", "HOOK") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (to.code.length > 0 && from != address(0)) {
            // Ignore failures, like a lenient token implementation would.
            (bool ok,) = to.call(abi.encodeWithSignature("onTokenReceived()"));
            ok;
        }
    }
}

/// @dev TEST ONLY. Takes a 1% fee on every transfer, so the receiver gets less than sent.
contract FeeOnTransferToken is ERC20 {
    constructor() ERC20("Fee Token", "FEE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 100;
            super._update(from, address(0xFEE), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

interface IEscrowLike {
    function withdraw(address token) external;
}

/// @dev TEST ONLY. A tenant contract that tries to withdraw twice in one call.
contract ReentrantTenant {
    IEscrowLike public immutable escrow;
    address public token;
    uint256 public reentryAttempts;
    bool public reentrySucceeded;

    constructor(IEscrowLike escrow_) {
        escrow = escrow_;
    }

    function call(address target, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        return ret;
    }

    function attack(address token_) external {
        token = token_;
        escrow.withdraw(token_);
    }

    function onTokenReceived() external {
        if (reentryAttempts == 0) {
            reentryAttempts++;
            try escrow.withdraw(token) {
                reentrySucceeded = true;
            } catch {}
        }
    }
}
