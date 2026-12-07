// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {HandbackEscrow} from "../contracts/HandbackEscrow.sol";
import {RentalRecord} from "../contracts/RentalRecord.sol";
import {TestStablecoin} from "../contracts/TestStablecoin.sol";
import {IRentalRecord, RecordData, Outcome, Role} from "../contracts/interfaces/IRentalRecord.sol";

contract HandbackEscrowTest is Test {
    HandbackEscrow escrow;
    RentalRecord records;
    TestStablecoin usd;

    uint256 constant LANDLORD_PK = 0xA11CE;
    address landlord;
    address tenant = makeAddr("tenant");
    address arbiter = makeAddr("arbiter");
    address stranger = makeAddr("stranger");
    address owner = makeAddr("owner");

    uint128 constant DEPOSIT = 1_000e6;
    uint64 leaseEnd;
    uint256 nextNonce;

    function setUp() public {
        vm.warp(1_750_000_000);
        landlord = vm.addr(LANDLORD_PK);
        usd = new TestStablecoin();
        records = new RentalRecord();
        address[] memory tokens = new address[](1);
        tokens[0] = address(usd);
        escrow = new HandbackEscrow(IRentalRecord(address(records)), owner, tokens);
        records.bindEscrow(address(escrow));

        leaseEnd = uint64(block.timestamp + 365 days);
        vm.startPrank(tenant);
        usd.faucet(10_000e6);
        usd.approve(address(escrow), type(uint256).max);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ helpers

    function _offer(uint128 deposit) internal returns (HandbackEscrow.LeaseOffer memory o) {
        o = HandbackEscrow.LeaseOffer({
            landlord: landlord,
            tenant: tenant,
            arbiter: arbiter,
            token: address(usd),
            deposit: deposit,
            endsAt: leaseEnd,
            agreementHash: keccak256("rental-agreement.pdf"),
            nonce: nextNonce++,
            offerExpiry: uint64(block.timestamp + 7 days)
        });
    }

    function _sign(HandbackEscrow.LeaseOffer memory o, uint256 pk) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, escrow.hashOffer(o));
        return abi.encodePacked(r, s, v);
    }

    function _open(uint128 deposit) internal returns (uint256 id) {
        HandbackEscrow.LeaseOffer memory o = _offer(deposit);
        bytes memory sig = _sign(o, LANDLORD_PK);
        vm.prank(tenant);
        id = escrow.createLease(o, sig);
    }

    function _openAndClaim(uint128 claim) internal returns (uint256 id) {
        id = _open(DEPOSIT);
        vm.warp(leaseEnd);
        vm.prank(landlord);
        escrow.fileClaim(id, claim, "Broken oven door");
    }

    function _status(uint256 id) internal view returns (HandbackEscrow.Status) {
        return escrow.getLease(id).status;
    }

    function _assertConserved(uint256 id) internal view {
        HandbackEscrow.Lease memory l = escrow.getLease(id);
        assertEq(uint256(l.paidToTenant) + l.paidToLandlord, l.deposit, "deposit not conserved");
        assertEq(
            usd.balanceOf(address(escrow)),
            escrow.withdrawable(tenant, address(usd)) + escrow.withdrawable(landlord, address(usd)),
            "escrow balance != credits"
        );
    }

    // ------------------------------------------------------------------ opening

    function test_CreateLease_StoresTermsAndPullsDeposit() public {
        uint256 id = _open(DEPOSIT);
        HandbackEscrow.Lease memory l = escrow.getLease(id);
        assertEq(id, 1);
        assertEq(l.landlord, landlord);
        assertEq(l.tenant, tenant);
        assertEq(l.arbiter, arbiter);
        assertEq(l.deposit, DEPOSIT);
        assertEq(uint8(l.status), uint8(HandbackEscrow.Status.Active));
        assertEq(usd.balanceOf(address(escrow)), DEPOSIT);
        assertEq(escrow.leasesOf(tenant).length, 1);
        assertEq(escrow.leasesOf(arbiter)[0], id);
    }

    function test_RevertWhen_SignedByWrongKey() public {
        HandbackEscrow.LeaseOffer memory o = _offer(DEPOSIT);
        bytes memory sig = _sign(o, 0xBAD);
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.InvalidSignature.selector);
        escrow.createLease(o, sig);
    }

    function test_RevertWhen_TermsTamperedAfterSigning() public {
        HandbackEscrow.LeaseOffer memory o = _offer(DEPOSIT);
        bytes memory sig = _sign(o, LANDLORD_PK);
        o.deposit = 1e6; // tenant tries to lower the deposit
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.InvalidSignature.selector);
        escrow.createLease(o, sig);
    }

    function test_RevertWhen_OfferReplayed() public {
        HandbackEscrow.LeaseOffer memory o = _offer(DEPOSIT);
        bytes memory sig = _sign(o, LANDLORD_PK);
        vm.startPrank(tenant);
        escrow.createLease(o, sig);
        vm.expectRevert(HandbackEscrow.NonceAlreadyUsed.selector);
        escrow.createLease(o, sig);
        vm.stopPrank();
    }

    function test_RevertWhen_OfferCancelled() public {
        HandbackEscrow.LeaseOffer memory o = _offer(DEPOSIT);
        bytes memory sig = _sign(o, LANDLORD_PK);
        vm.prank(landlord);
        escrow.cancelOffer(o.nonce);
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.NonceAlreadyUsed.selector);
        escrow.createLease(o, sig);
    }

    function test_RevertWhen_OfferExpired() public {
        HandbackEscrow.LeaseOffer memory o = _offer(DEPOSIT);
        bytes memory sig = _sign(o, LANDLORD_PK);
        vm.warp(o.offerExpiry + 1);
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.OfferExpired.selector);
        escrow.createLease(o, sig);
    }

    function test_RevertWhen_SubmittedByNonTenant() public {
        HandbackEscrow.LeaseOffer memory o = _offer(DEPOSIT);
        bytes memory sig = _sign(o, LANDLORD_PK);
        vm.prank(stranger);
        vm.expectRevert(HandbackEscrow.NotTenant.selector);
        escrow.createLease(o, sig);
    }

    function test_RevertWhen_ArbiterIsAParty() public {
        HandbackEscrow.LeaseOffer memory o = _offer(DEPOSIT);
        o.arbiter = tenant;
        bytes memory sig = _sign(o, LANDLORD_PK);
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.InvalidParties.selector);
        escrow.createLease(o, sig);
    }

    function test_RevertWhen_TokenNotAllowed() public {
        TestStablecoin other = new TestStablecoin();
        HandbackEscrow.LeaseOffer memory o = _offer(DEPOSIT);
        o.token = address(other);
        bytes memory sig = _sign(o, LANDLORD_PK);
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.TokenNotAllowed.selector);
        escrow.createLease(o, sig);
    }

    function test_RevertWhen_EndDateInPastOrTooFar() public {
        HandbackEscrow.LeaseOffer memory o = _offer(DEPOSIT);
        o.endsAt = uint64(block.timestamp);
        bytes memory sig = _sign(o, LANDLORD_PK);
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.InvalidEndDate.selector);
        escrow.createLease(o, sig);

        o.endsAt = uint64(block.timestamp + 6 * 365 days);
        sig = _sign(o, LANDLORD_PK);
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.InvalidEndDate.selector);
        escrow.createLease(o, sig);
    }

    function test_Pause_BlocksNewLeasesButNotExistingOnes() public {
        uint256 id = _open(DEPOSIT);
        vm.prank(owner);
        escrow.pause();

        HandbackEscrow.LeaseOffer memory o = _offer(DEPOSIT);
        bytes memory sig = _sign(o, LANDLORD_PK);
        vm.prank(tenant);
        vm.expectRevert(); // EnforcedPause
        escrow.createLease(o, sig);

        // Existing lease still settles and pays out while paused.
        vm.prank(landlord);
        escrow.releaseDeposit(id);
        vm.prank(tenant);
        escrow.withdraw(address(usd));
        assertEq(usd.balanceOf(tenant), 10_000e6);
    }

    function test_RevertWhen_NonOwnerAdmin() public {
        vm.prank(stranger);
        vm.expectRevert();
        escrow.pause();
        vm.prank(stranger);
        vm.expectRevert();
        escrow.setTokenAllowed(address(1), true);
    }

    function test_RejectsEther() public {
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        (bool ok,) = address(escrow).call{value: 1 ether}("");
        assertFalse(ok);
        vm.prank(stranger);
        (ok,) = address(escrow).call{value: 1 ether}(hex"deadbeef");
        assertFalse(ok);
    }

    // ------------------------------------------------------------------ evidence

    function _one(bytes32 h, string memory label) internal pure returns (bytes32[] memory hs, string[] memory ls) {
        hs = new bytes32[](1);
        ls = new string[](1);
        hs[0] = h;
        ls[0] = label;
    }

    function test_RecordEvidence_BatchEmitsOneEventPerFile() public {
        uint256 id = _open(DEPOSIT);
        bytes32[] memory hs = new bytes32[](2);
        string[] memory ls = new string[](2);
        (hs[0], hs[1]) = (keccak256("kitchen.jpg"), keccak256("bathroom.jpg"));
        (ls[0], ls[1]) = ("kitchen.jpg", "bathroom.jpg");
        vm.expectEmit(true, true, false, true);
        emit HandbackEscrow.EvidenceRecorded(id, tenant, HandbackEscrow.EvidenceKind.MoveIn, hs[0], ls[0]);
        vm.expectEmit(true, true, false, true);
        emit HandbackEscrow.EvidenceRecorded(id, tenant, HandbackEscrow.EvidenceKind.MoveIn, hs[1], ls[1]);
        vm.prank(tenant);
        escrow.recordEvidence(id, HandbackEscrow.EvidenceKind.MoveIn, hs, ls);
    }

    function test_RevertWhen_EvidenceFromStrangerOrBadBatch() public {
        uint256 id = _open(DEPOSIT);
        (bytes32[] memory hs, string[] memory ls) = _one(bytes32(0), "");
        vm.prank(stranger);
        vm.expectRevert(HandbackEscrow.NotParty.selector);
        escrow.recordEvidence(id, HandbackEscrow.EvidenceKind.Other, hs, ls);

        vm.startPrank(tenant);
        vm.expectRevert(HandbackEscrow.InvalidEvidenceBatch.selector);
        escrow.recordEvidence(id, HandbackEscrow.EvidenceKind.Other, new bytes32[](0), new string[](0));
        vm.expectRevert(HandbackEscrow.InvalidEvidenceBatch.selector);
        escrow.recordEvidence(id, HandbackEscrow.EvidenceKind.Other, new bytes32[](2), new string[](1));
        vm.expectRevert(HandbackEscrow.InvalidEvidenceBatch.selector);
        escrow.recordEvidence(id, HandbackEscrow.EvidenceKind.Other, new bytes32[](21), new string[](21));
        vm.stopPrank();
    }

    function test_RevertWhen_ClaimReasonMissingOrTooLong() public {
        uint256 id = _open(DEPOSIT);
        vm.warp(leaseEnd);
        vm.startPrank(landlord);
        vm.expectRevert(HandbackEscrow.InvalidReason.selector);
        escrow.fileClaim(id, 1e6, "");
        vm.expectRevert(HandbackEscrow.InvalidReason.selector);
        escrow.fileClaim(id, 1e6, string(new bytes(501)));
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ happy paths

    function test_ReleaseDeposit_FullRefund() public {
        uint256 id = _open(DEPOSIT);
        vm.prank(landlord);
        escrow.releaseDeposit(id);
        assertEq(escrow.withdrawable(tenant, address(usd)), DEPOSIT);
        assertEq(uint8(escrow.getLease(id).outcome), uint8(Outcome.ReleasedByLandlord));
        _assertConserved(id);
    }

    function test_NoClaim_AutoRefundAfterWindow() public {
        uint256 id = _open(DEPOSIT);
        uint256 availableAt = leaseEnd + escrow.CLAIM_WINDOW();
        vm.warp(availableAt - 1);
        vm.expectRevert(abi.encodeWithSelector(HandbackEscrow.TooEarly.selector, availableAt));
        escrow.finalize(id);

        vm.warp(availableAt);
        vm.prank(stranger); // anyone can trigger it
        escrow.finalize(id);
        assertEq(escrow.withdrawable(tenant, address(usd)), DEPOSIT);
        assertEq(uint8(escrow.getLease(id).outcome), uint8(Outcome.NoClaimFiled));
        _assertConserved(id);
    }

    // ------------------------------------------------------------------ claims

    function test_FileClaim_ReleasesUnclaimedPartImmediately() public {
        uint256 id = _openAndClaim(300e6);
        assertEq(escrow.withdrawable(tenant, address(usd)), 700e6);
        assertEq(uint8(_status(id)), uint8(HandbackEscrow.Status.Claimed));
    }

    function test_RevertWhen_ClaimBeforeLeaseEnds() public {
        uint256 id = _open(DEPOSIT);
        vm.prank(landlord);
        vm.expectRevert(HandbackEscrow.LeaseNotEnded.selector);
        escrow.fileClaim(id, 1e6, "x");
    }

    function test_RevertWhen_ClaimAfterWindow() public {
        uint256 id = _open(DEPOSIT);
        vm.warp(leaseEnd + escrow.CLAIM_WINDOW());
        vm.prank(landlord);
        vm.expectRevert(HandbackEscrow.ClaimWindowClosed.selector);
        escrow.fileClaim(id, 1e6, "x");
    }

    function test_RevertWhen_ClaimExceedsDepositOrByNonLandlord() public {
        uint256 id = _open(DEPOSIT);
        vm.warp(leaseEnd);
        vm.prank(landlord);
        vm.expectRevert(HandbackEscrow.InvalidAmount.selector);
        escrow.fileClaim(id, DEPOSIT + 1, "x");
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.NotLandlord.selector);
        escrow.fileClaim(id, 1e6, "x");
    }

    function test_TenantAcceptsClaimInFull() public {
        uint256 id = _openAndClaim(300e6);
        vm.prank(tenant);
        escrow.respondToClaim(id, 300e6);
        assertEq(escrow.withdrawable(landlord, address(usd)), 300e6);
        assertEq(uint8(escrow.getLease(id).outcome), uint8(Outcome.ClaimAccepted));
        _assertConserved(id);
    }

    function test_TenantSilence_ClaimStands() public {
        uint256 id = _openAndClaim(300e6);
        vm.warp(block.timestamp + escrow.RESPONSE_WINDOW());
        escrow.finalize(id);
        assertEq(escrow.withdrawable(landlord, address(usd)), 300e6);
        assertEq(uint8(escrow.getLease(id).outcome), uint8(Outcome.ClaimUncontested));
        _assertConserved(id);
    }

    function test_LandlordWithdrawsClaim() public {
        uint256 id = _openAndClaim(300e6);
        vm.prank(landlord);
        escrow.releaseDeposit(id);
        assertEq(escrow.withdrawable(tenant, address(usd)), DEPOSIT);
        _assertConserved(id);
    }

    // ------------------------------------------------------------------ disputes

    function _dispute(uint128 claim, uint128 accepted) internal returns (uint256 id) {
        id = _openAndClaim(claim);
        vm.prank(tenant);
        escrow.respondToClaim(id, accepted);
    }

    function test_PartialAccept_CreatesDispute() public {
        uint256 id = _dispute(300e6, 100e6);
        HandbackEscrow.Lease memory l = escrow.getLease(id);
        assertEq(uint8(l.status), uint8(HandbackEscrow.Status.Disputed));
        assertEq(l.disputedAmount, 200e6);
        assertEq(escrow.withdrawable(landlord, address(usd)), 100e6);
        assertEq(escrow.withdrawable(tenant, address(usd)), 700e6);
    }

    function test_ArbiterSplitsOnlyDisputedAmount() public {
        uint256 id = _dispute(300e6, 100e6);
        vm.prank(arbiter);
        vm.expectRevert(HandbackEscrow.InvalidAmount.selector);
        escrow.resolveDispute(id, 200e6 + 1);

        vm.prank(arbiter);
        escrow.resolveDispute(id, 150e6);
        assertEq(escrow.withdrawable(tenant, address(usd)), 850e6);
        assertEq(escrow.withdrawable(landlord, address(usd)), 150e6);
        assertEq(escrow.withdrawable(arbiter, address(usd)), 0);
        (uint32 resolved,, uint64 bpsSum) = escrow.arbiterStats(arbiter);
        assertEq(resolved, 1);
        assertEq(bpsSum, 7_500);
        _assertConserved(id);
    }

    function test_RevertWhen_NonArbiterResolves() public {
        uint256 id = _dispute(300e6, 0);
        vm.prank(landlord);
        vm.expectRevert(HandbackEscrow.NotArbiter.selector);
        escrow.resolveDispute(id, 0);
    }

    function test_Settlement_ExecutesWhenOffersMatch() public {
        uint256 id = _dispute(300e6, 0);
        vm.prank(landlord);
        escrow.proposeSettlement(id, 100e6);
        assertEq(uint8(_status(id)), uint8(HandbackEscrow.Status.Disputed));
        vm.prank(tenant);
        escrow.proposeSettlement(id, 150e6); // counter-offer: no match
        assertEq(uint8(_status(id)), uint8(HandbackEscrow.Status.Disputed));
        vm.prank(landlord);
        escrow.proposeSettlement(id, 150e6); // landlord meets the tenant
        assertEq(uint8(escrow.getLease(id).outcome), uint8(Outcome.Settled));
        assertEq(escrow.withdrawable(tenant, address(usd)), 850e6);
        _assertConserved(id);
    }

    function test_Settlement_ConcessionExecutesInstantly() public {
        uint256 id = _dispute(300e6, 0);
        vm.prank(tenant);
        escrow.proposeSettlement(id, 0); // tenant gives up the disputed amount
        assertEq(uint8(escrow.getLease(id).outcome), uint8(Outcome.Settled));
        assertEq(escrow.withdrawable(landlord, address(usd)), 300e6);
        _assertConserved(id);
    }

    function test_ArbiterTimeout_SplitsEvenly() public {
        uint256 id = _dispute(301e6 + 1, 0); // odd amount
        vm.warp(block.timestamp + escrow.ARBITRATION_WINDOW());
        vm.prank(arbiter);
        vm.expectRevert(HandbackEscrow.DeadlinePassed.selector);
        escrow.resolveDispute(id, 0);

        escrow.finalize(id);
        HandbackEscrow.Lease memory l = escrow.getLease(id);
        assertEq(uint8(l.outcome), uint8(Outcome.ArbiterTimeout));
        assertEq(l.paidToLandlord, 150_500_000); // floor half
        (, uint32 timedOut,) = escrow.arbiterStats(arbiter);
        assertEq(timedOut, 1);
        _assertConserved(id);
    }

    // ------------------------------------------------------------------ withdrawals

    function test_Withdraw_PaysOnceOnly() public {
        uint256 id = _open(DEPOSIT);
        vm.prank(landlord);
        escrow.releaseDeposit(id);
        vm.startPrank(tenant);
        escrow.withdraw(address(usd));
        vm.expectRevert(HandbackEscrow.NothingToWithdraw.selector);
        escrow.withdraw(address(usd));
        vm.stopPrank();
        assertEq(usd.balanceOf(address(escrow)), 0);
    }

    function test_RevertWhen_ActionOnClosedLease() public {
        uint256 id = _open(DEPOSIT);
        vm.prank(landlord);
        escrow.releaseDeposit(id);
        vm.expectRevert();
        escrow.finalize(id);
        vm.prank(landlord);
        vm.expectRevert();
        escrow.releaseDeposit(id);
    }

    // ------------------------------------------------------------------ rental records

    function test_Records_MintedToBothPartiesAndSoulbound() public {
        uint256 id = _dispute(300e6, 100e6);
        vm.prank(arbiter);
        escrow.resolveDispute(id, 200e6);

        uint256[] memory tenantRecs = records.recordsOf(tenant);
        uint256[] memory landlordRecs = records.recordsOf(landlord);
        assertEq(tenantRecs.length, 1);
        assertEq(landlordRecs.length, 1);

        RecordData memory r = records.recordOf(tenantRecs[0]);
        assertEq(uint8(r.role), uint8(Role.Tenant));
        assertEq(uint8(r.outcome), uint8(Outcome.Arbitrated));
        assertEq(r.returnedToTenant, 900e6);
        assertEq(records.returnedBps(tenantRecs[0]), 9_000);
        assertTrue(records.locked(tenantRecs[0]));

        vm.prank(tenant);
        vm.expectRevert(RentalRecord.Soulbound.selector);
        records.transferFrom(tenant, stranger, tenantRecs[0]);
        vm.prank(tenant);
        vm.expectRevert(RentalRecord.Soulbound.selector);
        records.approve(stranger, tenantRecs[0]);

        string memory uri = records.tokenURI(tenantRecs[0]);
        assertEq(bytes(uri).length > 100, true);
        assertTrue(records.supportsInterface(0xb45a3c0e)); // ERC-5192
    }

    function test_Records_OnlyEscrowCanMint() public {
        RecordData memory d;
        vm.expectRevert(RentalRecord.NotEscrow.selector);
        records.mint(stranger, d);
        vm.expectRevert(RentalRecord.AlreadyBound.selector);
        records.bindEscrow(stranger);
    }

    // ------------------------------------------------------------------ edge cases

    function test_Admin_UnpauseAndAllowList() public {
        vm.startPrank(owner);
        escrow.pause();
        escrow.unpause();
        vm.expectRevert(HandbackEscrow.ZeroAddress.selector);
        escrow.setTokenAllowed(address(0), true);
        vm.stopPrank();
        _open(DEPOSIT); // works again after unpause
    }

    function test_RevertWhen_ConstructedWithoutRecords() public {
        vm.expectRevert(HandbackEscrow.ZeroAddress.selector);
        new HandbackEscrow(IRentalRecord(address(0)), owner, new address[](0));
    }

    function test_RevertWhen_ZeroDeposit() public {
        HandbackEscrow.LeaseOffer memory o = _offer(0);
        bytes memory sig = _sign(o, LANDLORD_PK);
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.ZeroDeposit.selector);
        escrow.createLease(o, sig);
    }

    function test_RevertWhen_PermitPathWithUnlistedToken() public {
        HandbackEscrow.LeaseOffer memory o = _offer(DEPOSIT);
        o.token = address(0xdead);
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.TokenNotAllowed.selector);
        escrow.createLeaseWithPermit(o, "", 0, 0, bytes32(0), bytes32(0));
    }

    function test_RevertWhen_OfferCancelledTwice() public {
        vm.startPrank(landlord);
        escrow.cancelOffer(42);
        vm.expectRevert(HandbackEscrow.NonceAlreadyUsed.selector);
        escrow.cancelOffer(42);
        vm.stopPrank();
    }

    function test_RevertWhen_EvidenceOnUnknownLeaseOrLabelTooLong() public {
        (bytes32[] memory hs, string[] memory ls) = _one(bytes32(0), "");
        vm.prank(tenant);
        vm.expectRevert(
            abi.encodeWithSelector(HandbackEscrow.LeaseNotFound.selector, 99)
        );
        escrow.recordEvidence(99, HandbackEscrow.EvidenceKind.Other, hs, ls);

        uint256 id = _open(DEPOSIT);
        (hs, ls) = _one(bytes32(0), string(new bytes(97)));
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.LabelTooLong.selector);
        escrow.recordEvidence(id, HandbackEscrow.EvidenceKind.Other, hs, ls);
    }

    function test_RevertWhen_RespondingWronglyToClaim() public {
        uint256 id = _openAndClaim(300e6);
        vm.prank(landlord);
        vm.expectRevert(HandbackEscrow.NotTenant.selector);
        escrow.respondToClaim(id, 0);
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.InvalidAmount.selector);
        escrow.respondToClaim(id, 300e6 + 1);
        vm.warp(block.timestamp + escrow.RESPONSE_WINDOW());
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.DeadlinePassed.selector);
        escrow.respondToClaim(id, 0);
    }

    function test_RevertWhen_FinalizingEarlyInClaimOrDispute() public {
        uint256 id = _openAndClaim(300e6);
        uint256 deadline = escrow.getLease(id).deadline;
        vm.expectRevert(abi.encodeWithSelector(HandbackEscrow.TooEarly.selector, deadline));
        escrow.finalize(id);

        vm.prank(tenant);
        escrow.respondToClaim(id, 0);
        deadline = escrow.getLease(id).deadline;
        vm.expectRevert(abi.encodeWithSelector(HandbackEscrow.TooEarly.selector, deadline));
        escrow.finalize(id);
    }

    function test_RevertWhen_BadSettlementProposal() public {
        uint256 active = _open(DEPOSIT);
        uint256 id = _dispute(300e6, 0);
        vm.prank(tenant);
        vm.expectRevert(HandbackEscrow.InvalidAmount.selector);
        escrow.proposeSettlement(id, 300e6 + 1);
        vm.prank(stranger);
        vm.expectRevert(HandbackEscrow.NotParty.selector);
        escrow.proposeSettlement(id, 1);
        // Wrong phase: settlement is only for disputes.
        vm.prank(tenant);
        vm.expectRevert(
            abi.encodeWithSelector(HandbackEscrow.WrongStatus.selector, HandbackEscrow.Status.Disputed, HandbackEscrow.Status.Active)
        );
        escrow.proposeSettlement(active, 0);
    }

    function test_LandlordConcessionExecutesInstantly() public {
        uint256 id = _dispute(300e6, 0);
        vm.prank(landlord);
        escrow.proposeSettlement(id, 300e6);
        assertEq(escrow.withdrawable(tenant, address(usd)), DEPOSIT);
        _assertConserved(id);
    }

    function test_Records_BindingIsProtected() public {
        RentalRecord fresh = new RentalRecord();
        vm.prank(stranger);
        vm.expectRevert(RentalRecord.NotDeployer.selector);
        fresh.bindEscrow(stranger);
        vm.expectRevert(RentalRecord.ZeroAddress.selector);
        fresh.bindEscrow(address(0));
        vm.expectRevert(RentalRecord.Soulbound.selector);
        fresh.setApprovalForAll(stranger, true);
        assertEq(fresh.returnedBps(1), 0);
    }

    function test_Records_RenderEveryOutcome() public {
        for (uint8 o = 0; o <= uint8(Outcome.ArbiterTimeout); o++) {
            assertGt(bytes(records.outcomeLabel(Outcome(o))).length, 0);
        }
        // Large deposit exercises the thousands separator with zero-padding (1,005,000.00).
        usd.faucet(1); // keep faucet path covered
        vm.startPrank(tenant);
        for (uint256 i; i < 110; i++) usd.faucet(10_000e6);
        vm.stopPrank();
        uint256 id = _open(1_005_000e6);
        vm.prank(landlord);
        escrow.releaseDeposit(id);
        string memory uri = records.tokenURI(records.recordsOf(tenant)[0]);
        assertGt(bytes(uri).length, 0);
    }

    function test_RevertWhen_FaucetOverLimit() public {
        vm.expectRevert(abi.encodeWithSelector(TestStablecoin.FaucetLimitExceeded.selector, 10_001e6, 10_000e6));
        usd.faucet(10_001e6);
    }

    // ------------------------------------------------------------------ fuzzing

    /// @notice Whatever path a lease takes, every unit of the deposit ends up with exactly
    ///         one of the two parties and the escrow never holds more or less than it owes.
    function testFuzz_DepositIsAlwaysConserved(
        uint128 deposit,
        uint128 claim,
        uint128 accepted,
        uint128 share,
        uint8 path
    ) public {
        deposit = uint128(bound(deposit, 1, 10_000e6));
        claim = uint128(bound(claim, 1, deposit));
        accepted = uint128(bound(accepted, 0, claim));

        uint256 id = _open(deposit);
        vm.warp(leaseEnd);
        vm.prank(landlord);
        escrow.fileClaim(id, claim, "fuzz");
        vm.prank(tenant);
        escrow.respondToClaim(id, accepted);

        if (_status(id) == HandbackEscrow.Status.Disputed) {
            uint128 disputed = escrow.getLease(id).disputedAmount;
            share = uint128(bound(share, 0, disputed));
            uint8 p = path % 3;
            if (p == 0) {
                vm.prank(arbiter);
                escrow.resolveDispute(id, share);
            } else if (p == 1) {
                vm.prank(landlord);
                escrow.proposeSettlement(id, share);
                if (_status(id) != HandbackEscrow.Status.Closed) {
                    vm.prank(tenant);
                    escrow.proposeSettlement(id, share);
                }
            } else {
                vm.warp(block.timestamp + escrow.ARBITRATION_WINDOW());
                escrow.finalize(id);
            }
        }

        assertEq(uint8(_status(id)), uint8(HandbackEscrow.Status.Closed));
        _assertConserved(id);

        uint256 tenantOwed = escrow.withdrawable(tenant, address(usd));
        uint256 landlordOwed = escrow.withdrawable(landlord, address(usd));
        assertEq(tenantOwed + landlordOwed, deposit);
        if (tenantOwed > 0) {
            vm.prank(tenant);
            escrow.withdraw(address(usd));
        }
        if (landlordOwed > 0) {
            vm.prank(landlord);
            escrow.withdraw(address(usd));
        }
        assertEq(usd.balanceOf(address(escrow)), 0);
    }
}
