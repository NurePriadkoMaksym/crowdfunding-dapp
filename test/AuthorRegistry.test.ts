import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { deployFixture, ROLE, AS } from "./helpers";

describe("AuthorRegistry", () => {
  describe("constructor", () => {
    it("відхиляє нульову адресу адміна", async () => {
      const F = await ethers.getContractFactory("AuthorRegistry");
      await expect(F.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(F, "ZeroAddress");
    });
  });

  describe("applyAsAuthor", () => {
    it("зберігає профіль зі статусом Pending і генерує подію", async () => {
      const { registry, author2 } = await loadFixture(deployFixture);
      await expect(registry.connect(author2).applyAsAuthor("Bob"))
        .to.emit(registry, "AuthorApplied")
        .withArgs(author2.address, "Bob");
      const p = await registry.getProfile(author2.address);
      expect(p.status).to.equal(AS.Pending);
      expect(p.name).to.equal("Bob");
      expect(p.appliedAt).to.equal(await time.latest());
      expect(await registry.totalApplicants()).to.equal(2n); // author із фікстури + author2
    });

    it("відхиляє порожнє ім'я", async () => {
      const { registry, author2 } = await loadFixture(deployFixture);
      await expect(registry.connect(author2).applyAsAuthor("")).to.be.revertedWithCustomError(registry, "EmptyName");
    });

    it("відхиляє занадто довге ім'я", async () => {
      const { registry, author2 } = await loadFixture(deployFixture);
      await expect(registry.connect(author2).applyAsAuthor("x".repeat(51)))
        .to.be.revertedWithCustomError(registry, "NameTooLong")
        .withArgs(51);
    });

    it("не дає подати заявку вдруге", async () => {
      const { registry, author } = await loadFixture(deployFixture);
      await expect(registry.connect(author).applyAsAuthor("Again"))
        .to.be.revertedWithCustomError(registry, "AlreadyApplied")
        .withArgs(author.address);
    });
  });

  describe("модерація", () => {
    it("модератор схвалює заявку: видається AUTHOR_ROLE", async () => {
      const { registry, moderator, author2 } = await loadFixture(deployFixture);
      await registry.connect(author2).applyAsAuthor("Bob");
      await expect(registry.connect(moderator).approveAuthor(author2.address))
        .to.emit(registry, "AuthorApproved")
        .withArgs(author2.address, moderator.address);
      expect(await registry.isAuthor(author2.address)).to.equal(true);
      expect(await registry.hasRole(ROLE.AUTHOR, author2.address)).to.equal(true);
    });

    it("не дає схвалити того, хто не в статусі Pending", async () => {
      const { registry, moderator, stranger } = await loadFixture(deployFixture);
      await expect(registry.connect(moderator).approveAuthor(stranger.address))
        .to.be.revertedWithCustomError(registry, "NotPending")
        .withArgs(stranger.address);
    });

    it("не дає звичайному користувачу схвалювати авторів", async () => {
      const { registry, stranger, author2 } = await loadFixture(deployFixture);
      await registry.connect(author2).applyAsAuthor("Bob");
      await expect(registry.connect(stranger).approveAuthor(author2.address))
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
        .withArgs(stranger.address, ROLE.MODERATOR);
    });

    it("відхилена заявка повертає статус None, повторна заявка не дублює запис у списку", async () => {
      const { registry, moderator, author2 } = await loadFixture(deployFixture);
      await registry.connect(author2).applyAsAuthor("Bob");
      await expect(registry.connect(moderator).rejectApplication(author2.address))
        .to.emit(registry, "AuthorRejected")
        .withArgs(author2.address, moderator.address);
      expect((await registry.getProfile(author2.address)).status).to.equal(AS.None);

      await registry.connect(author2).applyAsAuthor("Bob v2");
      expect(await registry.totalApplicants()).to.equal(2n);
    });

    it("rejectApplication працює лише для Pending", async () => {
      const { registry, moderator, author } = await loadFixture(deployFixture);
      await expect(registry.connect(moderator).rejectApplication(author.address))
        .to.be.revertedWithCustomError(registry, "NotPending")
        .withArgs(author.address);
    });

    it("revokeAuthor забирає роль і ставить статус Revoked", async () => {
      const { registry, moderator, author } = await loadFixture(deployFixture);
      await expect(registry.connect(moderator).revokeAuthor(author.address))
        .to.emit(registry, "AuthorRevoked")
        .withArgs(author.address, moderator.address);
      expect(await registry.isAuthor(author.address)).to.equal(false);
      expect((await registry.getProfile(author.address)).status).to.equal(AS.Revoked);
    });

    it("revokeAuthor працює лише для Approved", async () => {
      const { registry, moderator, stranger } = await loadFixture(deployFixture);
      await expect(registry.connect(moderator).revokeAuthor(stranger.address))
        .to.be.revertedWithCustomError(registry, "NotApproved")
        .withArgs(stranger.address);
    });
  });

  describe("recordCampaign", () => {
    it("лише CAMPAIGN_MANAGER_ROLE може збільшувати лічильник", async () => {
      const { registry, stranger, author } = await loadFixture(deployFixture);
      await expect(registry.connect(stranger).recordCampaign(author.address))
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
        .withArgs(stranger.address, ROLE.CAMPAIGN_MANAGER);
    });
  });

  describe("ролі та читання", () => {
    it("isAdmin / isModerator / isPauser повертають правильні значення", async () => {
      const { registry, owner, moderator, pauser, stranger } = await loadFixture(deployFixture);
      expect(await registry.isAdmin(owner.address)).to.equal(true);
      expect(await registry.isAdmin(stranger.address)).to.equal(false);
      expect(await registry.isModerator(moderator.address)).to.equal(true);
      expect(await registry.isModerator(stranger.address)).to.equal(false);
      expect(await registry.isPauser(pauser.address)).to.equal(true);
      expect(await registry.isPauser(stranger.address)).to.equal(false);
    });

    it("getApplicants повертає записи порціями та обмежує розмір порції", async () => {
      const { registry, author2, backer1, backer2 } = await loadFixture(deployFixture);
      await registry.connect(author2).applyAsAuthor("B");
      await registry.connect(backer1).applyAsAuthor("C");
      await registry.connect(backer2).applyAsAuthor("D");
      // у фікстурі вже є 1 заявник (author), разом 4

      const [p1, prof1] = await registry.getApplicants(0, 2);
      expect(p1.length).to.equal(2);
      expect(prof1[0].name).to.equal("Alice");

      const [p2] = await registry.getApplicants(2, 10);
      expect(p2.length).to.equal(2);

      const [p3] = await registry.getApplicants(4, 10); // offset за межами
      expect(p3.length).to.equal(0);

      const [p4] = await registry.getApplicants(0, 1000); // limit обрізається до MAX_PAGE_SIZE
      expect(p4.length).to.equal(4);
    });
  });
});
