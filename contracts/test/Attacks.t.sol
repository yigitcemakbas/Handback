// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {HandbackEscrow} from "../contracts/HandbackEscrow.sol";
import {RentalRecord} from "../contracts/RentalRecord.sol";
import {IRentalRecord} from "../contracts/interfaces/IRentalRecord.sol";
import {HookToken, FeeOnTransferToken, ReentrantTenant, IEscrowLike} from "../contracts/mocks/AttackMocks.sol";

/// @notice Attack scenarios mapped to the OWASP Smart Contract Top 10 (2026).
contract AttacksTest is Test {
    HandbackEscrow escrow;
    RentalRecord records;
    HookToken hook;
    FeeOnTransferToken feeToken;

    uint256 constant LANDLORD_PK = 0xA11CE;
    address landlord;
    address arbiter = makeAddr("arbiter");
    address owner = makeAddr("owner");

    function setUp() public {
        vm.warp(1_750_000_000);
        landlord = vm.addr(LANDLORD_PK);
        hook = new HookToken();
        feeToken = new FeeOnTransferToken();
        records = new RentalRecord();
        address[] memory tokens = new address[](2);
        tokens[0] = address(hook);
        tokens[1] = address(feeToken);
        // Worst case: the owner mistakenly allow-lists two badly behaved tokens.
        escrow = new HandbackEscrow(IRentalRecord(address(records)), owner, tokens);
        records.bindEscrow(address(escrow));
    }

    function _offer(address tenant, address token, uint128 deposit, uint256 nonce)
        internal
        view
        returns (HandbackEscrow.LeaseOffer memory o, bytes memory sig)
    {
        o = HandbackEscrow.LeaseOffer({
            landlord: landlord,
            tenant: tenant,
            arbiter: arbiter,
            token: token,
            deposit: deposit,
            endsAt: uint64(block.timestamp + 30 days),
            agreementHash: bytes32(0),
            nonce: nonce,
            offerExpiry: uint64(block.timestamp + 1 days)
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(LANDLORD_PK, escrow.hashOffer(o));
        sig = abi.encodePacked(r, s, v);
    }

    /// SC08 Reentrancy: a malicious tenant re-enters `withdraw` from a token callback.
    function test_ReentrantWithdrawIsBlocked() public {
        ReentrantTenant attacker = new ReentrantTenant(IEscrowLike(address(escrow)));
        hook.mint(address(attacker), 1_000e18);

        // A second, honest lease so the escrow holds other people's money too.
        address victim = makeAddr("victim");
        hook.mint(victim, 1_000e18);
        (HandbackEscrow.LeaseOffer memory vo, bytes memory vsig) = _offer(victim, address(hook), 1_000e18, 1);
        vm.startPrank(victim);
        hook.approve(address(escrow), type(uint256).max);
        escrow.createLease(vo, vsig);
        vm.stopPrank();

        (HandbackEscrow.LeaseOffer memory o, bytes memory sig) = _offer(address(attacker), address(hook), 100e18, 2);
        attacker.call(address(hook), abi.encodeCall(hook.approve, (address(escrow), type(uint256).max)));
        attacker.call(address(escrow), abi.encodeCall(escrow.createLease, (o, sig)));

        vm.prank(landlord);
        escrow.releaseDeposit(2);
        assertEq(hook.balanceOf(address(escrow)), 1_100e18);

        attacker.attack(address(hook));

        assertEq(attacker.reentryAttempts(), 1, "callback should have tried to re-enter");
        assertFalse(attacker.reentrySucceeded(), "re-entry must fail");
        assertEq(hook.balanceOf(address(attacker)), 1_000e18, "attacker got only its own deposit back");
        assertEq(hook.balanceOf(address(escrow)), 1_000e18, "victim's deposit untouched");
    }

    /// SC06 Unchecked external calls / SC02 logic: fee-on-transfer tokens would make the
    /// escrow insolvent (it would owe more than it holds). Balance-delta check rejects them.
    function test_FeeOnTransferTokenRejected() public {
        address tenant = makeAddr("tenant");
        feeToken.mint(tenant, 1_000e18);
        (HandbackEscrow.LeaseOffer memory o, bytes memory sig) = _offer(tenant, address(feeToken), 500e18, 3);
        vm.startPrank(tenant);
        feeToken.approve(address(escrow), type(uint256).max);
        vm.expectRevert(HandbackEscrow.UnsupportedToken.selector);
        escrow.createLease(o, sig);
        vm.stopPrank();
    }

    /// Signature replay across deployments: the EIP-712 domain binds chain id + contract.
    function test_SignatureNotValidOnAnotherDeployment() public {
        address tenant = makeAddr("tenant");
        hook.mint(tenant, 1_000e18);
        (HandbackEscrow.LeaseOffer memory o, bytes memory sig) = _offer(tenant, address(hook), 500e18, 4);

        address[] memory tokens = new address[](1);
        tokens[0] = address(hook);
        RentalRecord records2 = new RentalRecord();
        HandbackEscrow escrow2 = new HandbackEscrow(IRentalRecord(address(records2)), owner, tokens);
        records2.bindEscrow(address(escrow2));

        vm.startPrank(tenant);
        hook.approve(address(escrow2), type(uint256).max);
        vm.expectRevert(HandbackEscrow.InvalidSignature.selector);
        escrow2.createLease(o, sig);
        vm.stopPrank();
    }

    /// SC01 Access control: the owner has no path to user funds.
    function test_OwnerCannotTakeDeposits() public {
        address tenant = makeAddr("tenant");
        hook.mint(tenant, 1_000e18);
        (HandbackEscrow.LeaseOffer memory o, bytes memory sig) = _offer(tenant, address(hook), 500e18, 5);
        vm.startPrank(tenant);
        hook.approve(address(escrow), type(uint256).max);
        escrow.createLease(o, sig);
        vm.stopPrank();

        vm.startPrank(owner);
        escrow.pause();
        escrow.setTokenAllowed(address(hook), false);
        vm.expectRevert(HandbackEscrow.NothingToWithdraw.selector);
        escrow.withdraw(address(hook));
        vm.stopPrank();
        assertEq(hook.balanceOf(address(escrow)), 500e18);

        // Even with the token de-listed and the contract paused, the tenant still gets paid.
        vm.prank(landlord);
        escrow.releaseDeposit(1);
        vm.prank(tenant);
        escrow.withdraw(address(hook));
        assertEq(hook.balanceOf(tenant), 1_000e18);
    }
}
