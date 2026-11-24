import { expect } from "chai";
import hre, { ethers } from "hardhat";
import fs from "fs";
import path from "path";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { deployFixture, ROLE, ETH, DAY, FEE_BPS } from "./helpers";

/**
 * Крок 6: таблиця "до і після" для двох найдорожчих функцій.
 *  ДО   — contracts/gas/CrowdfundingBaseline.sol (перша, наївна ітерація)
 *  ПІСЛЯ — contracts/Crowdfunding.sol (поточна версія)
 * Результат записується в reports/gas-optimization.md.
 */
describe("Оптимізація газу: до і після", function () {
  before(function () {
    // під solidity-coverage код інструментований, і вимірювання газу не мають сенсу
    if ((hre as any).__SOLIDITY_COVERAGE_RUNNING) this.skip();
  });

  const gasOf = async (p: Promise<any>) => (await (await p).wait()).gasUsed as bigint;

  it("createCampaign і contribute стали дешевшими", async () => {
    const f = await loadFixture(deployFixture);
    const base = await (await ethers.getContractFactory("CrowdfundingBaseline")).deploy(f.registry.target, FEE_BPS);
    await f.registry.grantRole(ROLE.CAMPAIGN_MANAGER, base.target);

    // Прогрів: перша кампанія в обох ініціалізує лічильники (однакова "холодна" вартість) і не вимірюється
    await base.connect(f.author).createCampaign("warm-up", ETH("10"), 7 * DAY);
    await f.crowd.connect(f.author).createCampaign("warm-up", ETH("10"), 7 * DAY);

    const createBefore = await gasOf(base.connect(f.author).createCampaign("Eco Project", ETH("10"), 7 * DAY));
    const createAfter = await gasOf(f.crowd.connect(f.author).createCampaign("Eco Project", ETH("10"), 7 * DAY));

    // contribute: id=1 в обох; backer1 прогріває, вимірюємо перший внесок backer2
    await base.connect(f.backer1).contribute(1, { value: ETH("1") });
    await f.crowd.connect(f.backer1).contribute(1, { value: ETH("1") });
    const contribBefore = await gasOf(base.connect(f.backer2).contribute(1, { value: ETH("1") }));
    const contribAfter = await gasOf(f.crowd.connect(f.backer2).contribute(1, { value: ETH("1") }));

    const rows = [
      ["createCampaign", createBefore, createAfter],
      ["contribute (перший внесок вкладника)", contribBefore, contribAfter],
    ] as const;

    let md = "| Функція | До, gas | Після, gas | Економія, gas | Економія, % |\n|---|---:|---:|---:|---:|\n";
    for (const [name, before, after] of rows) {
      const saved = before - after;
      const pct = (Number(saved) * 100) / Number(before);
      md += `| ${name} | ${before} | ${after} | ${saved} | ${pct.toFixed(1)} |\n`;
      expect(after, `${name}: після оптимізації має бути дешевше`).to.be.lt(before);
    }
    console.log("\n" + md);
    fs.mkdirSync(path.join(__dirname, "..", "reports"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "..", "reports", "gas-optimization.md"), md);
  });
});
