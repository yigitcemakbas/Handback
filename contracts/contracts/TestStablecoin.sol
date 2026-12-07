// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";

/// @title TestStablecoin (tUSD)
/// @notice A USD-pegged stand-in for USDC on local / test networks.
///         Six decimals like USDC, EIP-2612 `permit` so a tenant can approve
///         and fund a deposit in a single transaction.
/// @dev    TEST ONLY: anyone can mint from the faucet. Never deploy to mainnet.
contract TestStablecoin is ERC20, ERC20Permit {
    uint256 public constant FAUCET_LIMIT = 10_000 * 1e6;

    error FaucetLimitExceeded(uint256 requested, uint256 limit);

    constructor() ERC20("Test USD", "tUSD") ERC20Permit("Test USD") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Mint up to 10,000 tUSD to yourself.
    function faucet(uint256 amount) external {
        if (amount > FAUCET_LIMIT) revert FaucetLimitExceeded(amount, FAUCET_LIMIT);
        _mint(msg.sender, amount);
    }
}
