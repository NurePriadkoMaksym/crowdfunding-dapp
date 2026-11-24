import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { anyValue } from "@nomicfoundation/hardhat-chai-matchers/withArgs";
import {
  deployFixture, newCampaign, successfulCampaign, failedCampaign,
  ETH, HOUR, DAY, S, FEE_BPS, REWARD_PER_ETH, ROLE,
} from "./helpers";

describe("Crowdfunding", () => {
  // ---------------------------------------------------------------- конструктор
  describe("constructor", () => {
    it("зберігає параметри", async () => {
      const { crowd, registry, token } = await loadFixture(deployFixture);
      expect(await crowd.registry()).to.equal(registry.target);
      expect(await crowd.rewardToken()).to.equal(token.target);
      expect(await crowd.feeBps()).to.equal(FEE_BPS);
      expect(await crowd.rewardPerEth()).to.equal(REWARD_PER_ETH);
    });

    it("відхиляє нульові адреси, завелику комісію та нульовий курс винагороди", async () => {
      const { registry, token } = await loadFixture(deployFixture);
      const F = await ethers.getContractFactory("Crowdfunding");
      await expect(F.deploy(ethers.ZeroAddress, token.target, 250, 1n)).to.be.revertedWithCustomError(F, "ZeroAddress");
      await expect(F.deploy(registry.target, ethers.ZeroAddress, 250, 1n)).to.be.revertedWithCustomError(F, "ZeroAddress");
      await expect(F.deploy(registry.target, token.target, 1001, 1n))
        .to.be.revertedWithCustomError(F, "FeeTooHigh").withArgs(1001);
      await expect(F.deploy(registry.target, token.target, 250, 0n)).to.be.revertedWithCustomError(F, "InvalidRewardRate");
    });
  });

  // ------------------------------------------------------------ createCampaign
  describe("createCampaign", () => {
    it("створює кампанію, генерує подію й збільшує лічильник автора в реєстрі", async () => {
      const { crowd, registry, author } = await loadFixture(deployFixture);
      await expect(crowd.connect(author).createCampaign("Eco Project", ETH("10"), 7 * DAY))
        .to.emit(crowd, "CampaignCreated")
        .withArgs(0n, author.address, ETH("10"), anyValue, "Eco Project");

      const c = await crowd.getCampaign(0);
      expect(c.author).to.equal(author.address);
      expect(c.goal).to.equal(ETH("10"));
      expect(c.raised).to.equal(0n);
      expect(c.state).to.equal(S.Active);
      expect(c.feeBps).to.equal(FEE_BPS);
      expect(c.deadline).to.equal(BigInt(await time.latest()) + BigInt(7 * DAY));
      expect(c.title).to.equal("Eco Project");
      expect((await registry.getProfile(author.address)).campaignsCreated).to.equal(1n);
    });

    it("відхиляє не-автора", async () => {
      const { crowd, stranger } = await loadFixture(deployFixture);
      await expect(crowd.connect(stranger).createCampaign("X", ETH("1"), DAY))
        .to.be.revertedWithCustomError(crowd, "NotAuthor").withArgs(stranger.address);
    });

    it("відхиляє порожню та задовгу назву", async () => {
      const { crowd, author } = await loadFixture(deployFixture);
      await expect(crowd.connect(author).createCampaign("", ETH("1"), DAY)).to.be.revertedWithCustomError(crowd, "EmptyTitle");
      await expect(crowd.connect(author).createCampaign("x".repeat(81), ETH("1"), DAY))
        .to.be.revertedWithCustomError(crowd, "TitleTooLong").withArgs(81);
    });

    it("відхиляє нульову ціль і ціль більше за uint128", async () => {
      const { crowd, author } = await loadFixture(deployFixture);
      await expect(crowd.connect(author).createCampaign("X", 0, DAY))
        .to.be.revertedWithCustomError(crowd, "InvalidGoal").withArgs(0);
      await expect(crowd.connect(author).createCampaign("X", 2n ** 128n, DAY))
        .to.be.revertedWithCustomError(crowd, "InvalidGoal").withArgs(2n ** 128n);
    });

    it("перевіряє межі тривалості (граничні значення)", async () => {
      const { crowd, author } = await loadFixture(deployFixture);
      await expect(crowd.connect(author).createCampaign("X", ETH("1"), HOUR - 1))
        .to.be.revertedWithCustomError(crowd, "InvalidDuration").withArgs(HOUR - 1);
      await expect(crowd.connect(author).createCampaign("X", ETH("1"), 90 * DAY + 1))
        .to.be.revertedWithCustomError(crowd, "InvalidDuration").withArgs(90 * DAY + 1);
      await crowd.connect(author).createCampaign("min", ETH("1"), HOUR); // рівно мінімум
      await crowd.connect(author).createCampaign("max", ETH("1"), 90 * DAY); // рівно максимум
      expect(await crowd.campaignCount()).to.equal(2n);
    });

    it("заблоковано на паузі", async () => {
      const { crowd, author, pauser } = await loadFixture(deployFixture);
      await crowd.connect(pauser).pause();
      await expect(crowd.connect(author).createCampaign("X", ETH("1"), DAY))
        .to.be.revertedWithCustomError(crowd, "EnforcedPause");
    });

    it("позбавлений ролі автор більше не може створювати кампанії", async () => {
      const { crowd, registry, moderator, author } = await loadFixture(deployFixture);
      await registry.connect(moderator).revokeAuthor(author.address);
      await expect(crowd.connect(author).createCampaign("X", ETH("1"), DAY))
        .to.be.revertedWithCustomError(crowd, "NotAuthor");
    });
  });

  // ----------------------------------------------------------------- contribute
  describe("contribute", () => {
    it("приймає внесок, оновлює raised і генерує подію", async () => {
      const { crowd, author, backer1 } = await loadFixture(deployFixture);
      const { id } = await newCampaign(crowd, author);
      const tx = crowd.connect(backer1).contribute(id, { value: ETH("2") });
      await expect(tx).to.emit(crowd, "Contributed").withArgs(id, backer1.address, ETH("2"), ETH("2"));
      await expect(tx).to.changeEtherBalance(crowd, ETH("2"));
      expect(await crowd.contributions(id, backer1.address)).to.equal(ETH("2"));
      expect((await crowd.getCampaign(id)).raised).to.equal(ETH("2"));
    });

    it("сумує повторні внески одного вкладника", async () => {
      const { crowd, author, backer1 } = await loadFixture(deployFixture);
      const { id } = await newCampaign(crowd, author);
      await crowd.connect(backer1).contribute(id, { value: ETH("1") });
      await crowd.connect(backer1).contribute(id, { value: ETH("2") });
      expect(await crowd.contributions(id, backer1.address)).to.equal(ETH("3"));
    });

    it("відхиляє нульовий внесок і внесок менший за мінімум", async () => {
      const { crowd, author, backer1 } = await loadFixture(deployFixture);
      const { id } = await newCampaign(crowd, author);
      const min = await crowd.MIN_CONTRIBUTION();
      await expect(crowd.connect(backer1).contribute(id, { value: 0 }))
        .to.be.revertedWithCustomError(crowd, "ContributionTooSmall").withArgs(0, min);
      await expect(crowd.connect(backer1).contribute(id, { value: min - 1n }))
        .to.be.revertedWithCustomError(crowd, "ContributionTooSmall").withArgs(min - 1n, min);
      await crowd.connect(backer1).contribute(id, { value: min }); // рівно мінімум проходить
    });

    it("відхиляє неіснуючу кампанію", async () => {
      const { crowd, backer1 } = await loadFixture(deployFixture);
      await expect(crowd.connect(backer1).contribute(99, { value: ETH("1") }))
        .to.be.revertedWithCustomError(crowd, "CampaignNotFound").withArgs(99);
    });

    it("приймає внесок в останню секунду перед дедлайном, але не в момент дедлайну", async () => {
      const { crowd, author, backer1 } = await loadFixture(deployFixture);
      const { id, deadline } = await newCampaign(crowd, author);

      await time.setNextBlockTimestamp(deadline - 1n);
      await crowd.connect(backer1).contribute(id, { value: ETH("1") }); // timestamp = deadline-1: ще можна

      await time.setNextBlockTimestamp(deadline);
      await expect(crowd.connect(backer1).contribute(id, { value: ETH("1") }))
        .to.be.revertedWithCustomError(crowd, "CampaignEnded").withArgs(id, deadline);
    });

    it("відхиляє внесок після дедлайну (перша секунда після)", async () => {
      const { crowd, author, backer1 } = await loadFixture(deployFixture);
      const { id, deadline } = await newCampaign(crowd, author);
      await time.setNextBlockTimestamp(deadline + 1n);
      await expect(crowd.connect(backer1).contribute(id, { value: ETH("1") }))
        .to.be.revertedWithCustomError(crowd, "CampaignEnded");
    });

    it("відхиляє внесок у скасовану кампанію", async () => {
      const { crowd, author, backer1 } = await loadFixture(deployFixture);
      const { id } = await newCampaign(crowd, author);
      await crowd.connect(author).cancelCampaign(id);
      await expect(crowd.connect(backer1).contribute(id, { value: ETH("1") }))
        .to.be.revertedWithCustomError(crowd, "NotActive").withArgs(id, S.Cancelled);
    });

    it("заблоковано на паузі", async () => {
      const { crowd, author, backer1, pauser } = await loadFixture(deployFixture);
      const { id } = await newCampaign(crowd, author);
      await crowd.connect(pauser).pause();
      await expect(crowd.connect(backer1).contribute(id, { value: ETH("1") }))
        .to.be.revertedWithCustomError(crowd, "EnforcedPause");
    });

    it("контракт не приймає ETH напряму (без receive/fallback)", async () => {
      const { crowd, backer1 } = await loadFixture(deployFixture);
      await expect(backer1.sendTransaction({ to: crowd.target, value: 1n })).to.be.reverted;
    });
  });

  // ------------------------------------------------------------------- finalize
  describe("finalize", () => {
    it("до дедлайну відхиляється (остання секунда перед ним)", async () => {
      const { crowd, author } = await loadFixture(deployFixture);
      const { id, deadline } = await newCampaign(crowd, author);
      await time.setNextBlockTimestamp(deadline - 1n);
      await expect(crowd.finalize(id)).to.be.revertedWithCustomError(crowd, "DeadlineNotReached").withArgs(id, deadline);
    });

    it("рівно в момент дедлайну переводить у Successful, якщо ціль досягнуто", async () => {
      const { crowd, author, backer1 } = await loadFixture(deployFixture);
      const { id, deadline } = await newCampaign(crowd, author);
      await crowd.connect(backer1).contribute(id, { value: ETH("10") }); // рівно ціль
      await time.setNextBlockTimestamp(deadline);
      await expect(crowd.finalize(id)).to.emit(crowd, "CampaignFinalized").withArgs(id, S.Successful, ETH("10"));
      expect((await crowd.getCampaign(id)).state).to.equal(S.Successful);
    });

    it("переводить у Failed, якщо не вистачило навіть мінімально", async () => {
      const { crowd, author, backer1 } = await loadFixture(deployFixture);
      const { id, deadline } = await newCampaign(crowd, author);
      await crowd.connect(backer1).contribute(id, { value: ETH("10") - 1n });
      await time.setNextBlockTimestamp(deadline);
      await expect(crowd.finalize(id)).to.emit(crowd, "CampaignFinalized").withArgs(id, S.Failed, ETH("10") - 1n);
    });

    it("не можна завершити двічі", async () => {
      const f = await loadFixture(deployFixture);
      const id = await failedCampaign(f);
      await expect(f.crowd.finalize(id)).to.be.revertedWithCustomError(f.crowd, "NotActive").withArgs(id, S.Failed);
    });

    it("відхиляє неіснуючу кампанію", async () => {
      const { crowd } = await loadFixture(deployFixture);
      await expect(crowd.finalize(5)).to.be.revertedWithCustomError(crowd, "CampaignNotFound");
    });
  });

  // ------------------------------------------------------------- cancelCampaign
  describe("cancelCampaign", () => {
    it("автор скасовує свою кампанію", async () => {
      const { crowd, author } = await loadFixture(deployFixture);
      const { id } = await newCampaign(crowd, author);
      await expect(crowd.connect(author).cancelCampaign(id))
        .to.emit(crowd, "CampaignCancelled").withArgs(id, author.address);
      expect((await crowd.getCampaign(id)).state).to.equal(S.Cancelled);
    });

    it("модератор може скасувати чужу кампанію", async () => {
      const { crowd, author, moderator } = await loadFixture(deployFixture);
      const { id } = await newCampaign(crowd, author);
      await expect(crowd.connect(moderator).cancelCampaign(id))
        .to.emit(crowd, "CampaignCancelled").withArgs(id, moderator.address);
    });

    it("стороннім заборонено", async () => {
      const { crowd, author, stranger } = await loadFixture(deployFixture);
      const { id } = await newCampaign(crowd, author);
      await expect(crowd.connect(stranger).cancelCampaign(id))
        .to.be.revertedWithCustomError(crowd, "NotAllowed").withArgs(id, stranger.address);
    });

    it("після дедлайну скасувати не можна", async () => {
      const { crowd, author } = await loadFixture(deployFixture);
      const { id, deadline } = await newCampaign(crowd, author);
      await time.setNextBlockTimestamp(deadline);
      await expect(crowd.connect(author).cancelCampaign(id)).to.be.revertedWithCustomError(crowd, "CampaignEnded");
    });

    it("неактивну кампанію скасувати не можна", async () => {
      const { crowd, author } = await loadFixture(deployFixture);
      const { id } = await newCampaign(crowd, author);
      await crowd.connect(author).cancelCampaign(id);
      await expect(crowd.connect(author).cancelCampaign(id))
        .to.be.revertedWithCustomError(crowd, "NotActive").withArgs(id, S.Cancelled);
    });
  });

  // ------------------------------------------------------------------- withdraw
  describe("withdraw", () => {
    it("автор отримує зібране за мінусом комісії, комісія накопичується", async () => {
      const f = await loadFixture(deployFixture);
      const id = await successfulCampaign(f);
      const fee = (ETH("10") * FEE_BPS) / 10_000n; // 0.25 ETH
      const payout = ETH("10") - fee;

      const tx = f.crowd.connect(f.author).withdraw(id);
      await expect(tx).to.emit(f.crowd, "FundsWithdrawn").withArgs(id, f.author.address, payout, fee);
      await expect(tx).to.changeEtherBalances([f.author, f.crowd], [payout, -payout]);
      expect((await f.crowd.getCampaign(id)).state).to.equal(S.Paid);
      expect(await f.crowd.accruedFees()).to.equal(fee);
    });

    it("відхиляє виклик для активної та проваленої кампанії", async () => {
      const f = await loadFixture(deployFixture);
      const { id } = await newCampaign(f.crowd, f.author);
      await expect(f.crowd.connect(f.author).withdraw(id))
        .to.be.revertedWithCustomError(f.crowd, "NotSuccessful").withArgs(id, S.Active);

      const failedId = await failedCampaign(f);
      await expect(f.crowd.connect(f.author).withdraw(failedId))
        .to.be.revertedWithCustomError(f.crowd, "NotSuccessful").withArgs(failedId, S.Failed);
    });

    it("відхиляє не-автора кампанії", async () => {
      const f = await loadFixture(deployFixture);
      const id = await successfulCampaign(f);
      await expect(f.crowd.connect(f.stranger).withdraw(id))
        .to.be.revertedWithCustomError(f.crowd, "NotCampaignAuthor").withArgs(id, f.stranger.address);
    });

    it("повторне зняття неможливе", async () => {
      const f = await loadFixture(deployFixture);
      const id = await successfulCampaign(f);
      await f.crowd.connect(f.author).withdraw(id);
      await expect(f.crowd.connect(f.author).withdraw(id))
        .to.be.revertedWithCustomError(f.crowd, "NotSuccessful").withArgs(id, S.Paid);
    });

    it("заблоковано на паузі", async () => {
      const f = await loadFixture(deployFixture);
      const id = await successfulCampaign(f);
      await f.crowd.connect(f.pauser).pause();
      await expect(f.crowd.connect(f.author).withdraw(id)).to.be.revertedWithCustomError(f.crowd, "EnforcedPause");
    });

    it("якщо автор-контракт відхиляє ETH, транзакція відкочується (TransferFailed), стан не змінюється", async () => {
      const f = await loadFixture(deployFixture);
      const fwd = await (await ethers.getContractFactory("CallForwarder")).deploy();
      const call = (target: any, fn: string, args: any[], value = 0n) =>
        fwd.execute(target.target, target.interface.encodeFunctionData(fn, args), { value });

      await call(f.registry, "applyAsAuthor", ["Contract author"]);
      await f.registry.connect(f.moderator).approveAuthor(fwd.target);
      await call(f.crowd, "createCampaign", ["Rejecting author", ETH("1"), DAY]);
      const id = (await f.crowd.campaignCount()) - 1n;
      await f.crowd.connect(f.backer1).contribute(id, { value: ETH("1") });
      await time.increase(DAY);
      await f.crowd.finalize(id);

      await expect(call(f.crowd, "withdraw", [id])).to.be.revertedWithCustomError(f.crowd, "TransferFailed");
      expect((await f.crowd.getCampaign(id)).state).to.equal(S.Successful);
    });
  });

  // --------------------------------------------------------------------- refund
  describe("refund", () => {
    it("вкладник забирає внесок після провалу кампанії", async () => {
      const f = await loadFixture(deployFixture);
      const id = await failedCampaign(f);
      const tx = f.crowd.connect(f.backer1).refund(id);
      await expect(tx).to.emit(f.crowd, "Refunded").withArgs(id, f.backer1.address, ETH("2"));
      await expect(tx).to.changeEtherBalances([f.backer1, f.crowd], [ETH("2"), -ETH("2")]);
      expect(await f.crowd.contributions(id, f.backer1.address)).to.equal(0n);
    });

    it("вкладник забирає внесок зі скасованої кампанії", async () => {
      const f = await loadFixture(deployFixture);
      const { id } = await newCampaign(f.crowd, f.author);
      await f.crowd.connect(f.backer1).contribute(id, { value: ETH("1") });
      await f.crowd.connect(f.author).cancelCampaign(id);
      await expect(f.crowd.connect(f.backer1).refund(id)).to.changeEtherBalance(f.backer1, ETH("1"));
    });

    it("повторне повернення та повернення стороннім неможливі", async () => {
      const f = await loadFixture(deployFixture);
      const id = await failedCampaign(f);
      await f.crowd.connect(f.backer1).refund(id);
      await expect(f.crowd.connect(f.backer1).refund(id))
        .to.be.revertedWithCustomError(f.crowd, "NothingToRefund").withArgs(id, f.backer1.address);
      await expect(f.crowd.connect(f.stranger).refund(id)).to.be.revertedWithCustomError(f.crowd, "NothingToRefund");
    });

    it("недоступне для активної та успішної кампанії", async () => {
      const f = await loadFixture(deployFixture);
      const { id } = await newCampaign(f.crowd, f.author);
      await f.crowd.connect(f.backer1).contribute(id, { value: ETH("1") });
      await expect(f.crowd.connect(f.backer1).refund(id))
        .to.be.revertedWithCustomError(f.crowd, "RefundNotAvailable").withArgs(id, S.Active);

      const okId = await successfulCampaign(f);
      await expect(f.crowd.connect(f.backer1).refund(okId))
        .to.be.revertedWithCustomError(f.crowd, "RefundNotAvailable").withArgs(okId, S.Successful);
    });

    it("працює навіть на паузі (аварійна зупинка не блокує повернення коштів)", async () => {
      const f = await loadFixture(deployFixture);
      const id = await failedCampaign(f);
      await f.crowd.connect(f.pauser).pause();
      await expect(f.crowd.connect(f.backer2).refund(id)).to.changeEtherBalance(f.backer2, ETH("1"));
    });

    it("вкладник-контракт, що відхиляє ETH, не блокує інших вкладників", async () => {
      const f = await loadFixture(deployFixture);
      const fwd = await (await ethers.getContractFactory("CallForwarder")).deploy();
      const { id, deadline } = await newCampaign(f.crowd, f.author);
      await fwd.execute(f.crowd.target, f.crowd.interface.encodeFunctionData("contribute", [id]), { value: ETH("1") });
      await f.crowd.connect(f.backer1).contribute(id, { value: ETH("1") });
      await time.increaseTo(deadline);
      await f.crowd.finalize(id);

      await expect(
        fwd.execute(f.crowd.target, f.crowd.interface.encodeFunctionData("refund", [id]))
      ).to.be.revertedWithCustomError(f.crowd, "TransferFailed");
      // чужий refund працює незалежно — саме тому виплати зроблено за схемою "забирає сам"
      await expect(f.crowd.connect(f.backer1).refund(id)).to.changeEtherBalance(f.backer1, ETH("1"));
    });
  });

  // ---------------------------------------------------------------- claimReward
  describe("claimReward", () => {
    it("нараховує CRW пропорційно внеску", async () => {
      const f = await loadFixture(deployFixture);
      const id = await successfulCampaign(f);
      const tx = f.crowd.connect(f.backer1).claimReward(id);
      await expect(tx).to.emit(f.crowd, "RewardClaimed").withArgs(id, f.backer1.address, ETH("6000"));
      await expect(tx).to.changeTokenBalance(f.token, f.backer1, ETH("6000"));
      await f.crowd.connect(f.backer2).claimReward(id);
      expect(await f.token.totalSupply()).to.equal(ETH("10000"));
    });

    it("працює й після виплати авторові (стан Paid)", async () => {
      const f = await loadFixture(deployFixture);
      const id = await successfulCampaign(f);
      await f.crowd.connect(f.author).withdraw(id);
      await expect(f.crowd.connect(f.backer2).claimReward(id)).to.changeTokenBalance(f.token, f.backer2, ETH("4000"));
    });

    it("не можна отримати винагороду двічі", async () => {
      const f = await loadFixture(deployFixture);
      const id = await successfulCampaign(f);
      await f.crowd.connect(f.backer1).claimReward(id);
      await expect(f.crowd.connect(f.backer1).claimReward(id))
        .to.be.revertedWithCustomError(f.crowd, "AlreadyClaimed").withArgs(id, f.backer1.address);
    });

    it("не вкладнику нічого отримувати", async () => {
      const f = await loadFixture(deployFixture);
      const id = await successfulCampaign(f);
      await expect(f.crowd.connect(f.stranger).claimReward(id))
        .to.be.revertedWithCustomError(f.crowd, "NothingToClaim").withArgs(id, f.stranger.address);
    });

    it("недоступна для активної та проваленої кампанії", async () => {
      const f = await loadFixture(deployFixture);
      const { id } = await newCampaign(f.crowd, f.author);
      await expect(f.crowd.connect(f.backer1).claimReward(id))
        .to.be.revertedWithCustomError(f.crowd, "RewardNotAvailable").withArgs(id, S.Active);
      const failedId = await failedCampaign(f);
      await expect(f.crowd.connect(f.backer1).claimReward(failedId))
        .to.be.revertedWithCustomError(f.crowd, "RewardNotAvailable").withArgs(failedId, S.Failed);
    });
  });

  // ---------------------------------------------------------- комісії та адмін
  describe("комісії й адміністрування", () => {
    it("адмін забирає накопичену комісію", async () => {
      const f = await loadFixture(deployFixture);
      const id = await successfulCampaign(f);
      await f.crowd.connect(f.author).withdraw(id);
      const fee = (ETH("10") * FEE_BPS) / 10_000n;
      const tx = f.crowd.withdrawFees(f.stranger.address);
      await expect(tx).to.emit(f.crowd, "FeesWithdrawn").withArgs(f.stranger.address, fee);
      await expect(tx).to.changeEtherBalances([f.stranger, f.crowd], [fee, -fee]);
      expect(await f.crowd.accruedFees()).to.equal(0n);
      // після всіх виплат на контракті не лишається нічого зайвого
      expect(await ethers.provider.getBalance(f.crowd.target)).to.equal(0n);
    });

    it("withdrawFees: NoFees, ZeroAddress, NotAdmin", async () => {
      const f = await loadFixture(deployFixture);
      await expect(f.crowd.withdrawFees(f.owner.address)).to.be.revertedWithCustomError(f.crowd, "NoFees");
      await expect(f.crowd.withdrawFees(ethers.ZeroAddress)).to.be.revertedWithCustomError(f.crowd, "ZeroAddress");
      await expect(f.crowd.connect(f.stranger).withdrawFees(f.stranger.address))
        .to.be.revertedWithCustomError(f.crowd, "NotAdmin").withArgs(f.stranger.address);
    });

    it("withdrawFees: отримувач-контракт відхиляє ETH (TransferFailed)", async () => {
      const f = await loadFixture(deployFixture);
      const id = await successfulCampaign(f);
      await f.crowd.connect(f.author).withdraw(id);
      const fwd = await (await ethers.getContractFactory("CallForwarder")).deploy();
      await expect(f.crowd.withdrawFees(fwd.target)).to.be.revertedWithCustomError(f.crowd, "TransferFailed");
      expect(await f.crowd.accruedFees()).to.be.gt(0n); // стан відкотився
    });

    it("setFeeBps змінює комісію лише для нових кампаній", async () => {
      const f = await loadFixture(deployFixture);
      const { id: oldId } = await newCampaign(f.crowd, f.author);
      await expect(f.crowd.setFeeBps(500)).to.emit(f.crowd, "FeeChanged").withArgs(FEE_BPS, 500);
      const { id: newId } = await newCampaign(f.crowd, f.author);
      expect((await f.crowd.getCampaign(oldId)).feeBps).to.equal(FEE_BPS);
      expect((await f.crowd.getCampaign(newId)).feeBps).to.equal(500n);
    });

    it("setFeeBps: комісія не вища за 10 % і лише для адміна", async () => {
      const f = await loadFixture(deployFixture);
      await expect(f.crowd.setFeeBps(1001)).to.be.revertedWithCustomError(f.crowd, "FeeTooHigh").withArgs(1001);
      await f.crowd.setFeeBps(1000); // рівно межа
      await expect(f.crowd.connect(f.stranger).setFeeBps(1)).to.be.revertedWithCustomError(f.crowd, "NotAdmin");
    });
  });

  // ---------------------------------------------------------------------- пауза
  describe("аварійна зупинка", () => {
    it("pause/unpause доступні лише PAUSER_ROLE", async () => {
      const { crowd, pauser, stranger } = await loadFixture(deployFixture);
      await expect(crowd.connect(stranger).pause())
        .to.be.revertedWithCustomError(crowd, "NotPauser").withArgs(stranger.address);
      await expect(crowd.connect(pauser).pause()).to.emit(crowd, "Paused").withArgs(pauser.address);
      await expect(crowd.connect(stranger).unpause()).to.be.revertedWithCustomError(crowd, "NotPauser");
      await expect(crowd.connect(pauser).unpause()).to.emit(crowd, "Unpaused").withArgs(pauser.address);
    });

    it("після unpause система знову працює", async () => {
      const { crowd, author, pauser } = await loadFixture(deployFixture);
      await crowd.connect(pauser).pause();
      await crowd.connect(pauser).unpause();
      await newCampaign(crowd, author);
      expect(await crowd.campaignCount()).to.equal(1n);
    });
  });

  // -------------------------------------------------------------------- читання
  describe("читання сторінками", () => {
    it("getCampaigns повертає записи частинами, обрізає limit та offset", async () => {
      const { crowd, author } = await loadFixture(deployFixture);
      for (let i = 0; i < 5; i++) await newCampaign(crowd, author);

      expect((await crowd.getCampaigns(0, 2)).length).to.equal(2);
      expect((await crowd.getCampaigns(3, 10)).length).to.equal(2);
      expect((await crowd.getCampaigns(5, 10)).length).to.equal(0);
      expect((await crowd.getCampaigns(0, 1000)).length).to.equal(5); // ліміт порції 50 > 5 записів
    });

    it("getCampaign відхиляє неіснуючий id", async () => {
      const { crowd } = await loadFixture(deployFixture);
      await expect(crowd.getCampaign(0)).to.be.revertedWithCustomError(crowd, "CampaignNotFound").withArgs(0);
    });
  });

  // ------------------------------------------------------------ повний сценарій
  it("повний сценарій від двох акаунтів: заявка -> кампанія -> внески -> успіх -> виплата -> винагорода", async () => {
    const f = await loadFixture(deployFixture);
    await f.registry.connect(f.author2).applyAsAuthor("Bob");
    await f.registry.connect(f.moderator).approveAuthor(f.author2.address);
    const { id, deadline } = await newCampaign(f.crowd, f.author2, ETH("2"), DAY);
    await f.crowd.connect(f.backer1).contribute(id, { value: ETH("2") });
    await time.increaseTo(deadline);
    await f.crowd.finalize(id);
    await f.crowd.connect(f.author2).withdraw(id);
    await f.crowd.connect(f.backer1).claimReward(id);
    expect(await f.token.balanceOf(f.backer1.address)).to.equal(ETH("2000"));
    expect(await f.registry.hasRole(ROLE.AUTHOR, f.author2.address)).to.equal(true);
  });
});
