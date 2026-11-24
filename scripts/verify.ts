/**
 * Верифікація вихідного коду в Etherscan за адресами з deployments/<мережа>.json.
 * Запуск: npx hardhat run scripts/verify.ts --network sepolia
 * Потрібен ETHERSCAN_API_KEY у .env.
 */
import hre from "hardhat";
import fs from "fs";
import path from "path";

async function main() {
  const file = path.join(__dirname, "..", "deployments", `${hre.network.name}.json`);
  if (!fs.existsSync(file)) throw new Error(`Немає ${file}. Спершу виконайте розгортання.`);
  const { contracts } = JSON.parse(fs.readFileSync(file, "utf8"));

  for (const [name, { address, args }] of Object.entries<any>(contracts)) {
    console.log(`Верифікація ${name} (${address})...`);
    try {
      await hre.run("verify:verify", { address, constructorArguments: args });
      console.log(`  ✔ ${name}: https://${hre.network.name}.etherscan.io/address/${address}#code`);
    } catch (e: any) {
      if (/already verified/i.test(e.message)) console.log(`  ✔ ${name}: вже верифіковано`);
      else console.error(`  ✖ ${name}: ${e.message}`);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
