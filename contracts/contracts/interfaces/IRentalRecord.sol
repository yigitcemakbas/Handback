// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice How a lease's deposit was finally divided. Shared by the escrow and the record NFT.
enum Outcome {
    None,
    ReleasedByLandlord, // landlord returned the whole deposit voluntarily
    NoClaimFiled, // landlord let the claim window expire -> automatic full refund
    ClaimAccepted, // tenant accepted the landlord's claim in full
    ClaimUncontested, // tenant ignored the claim until the response window expired
    Settled, // both parties agreed on a split of the disputed amount
    Arbitrated, // the arbiter ruled on the disputed amount
    ArbiterTimeout // arbiter missed the deadline -> disputed amount split 50/50
}

enum Role {
    Tenant,
    Landlord
}

/// @notice Data stored in each soulbound rental record.
/// @dev Packed into 4 storage slots.
struct RecordData {
    uint64 leaseId;
    uint40 closedAt;
    Role role;
    Outcome outcome;
    address counterparty;
    address token;
    uint128 deposit;
    uint128 returnedToTenant;
}

interface IRentalRecord {
    function mint(address to, RecordData calldata data) external returns (uint256 tokenId);
}
