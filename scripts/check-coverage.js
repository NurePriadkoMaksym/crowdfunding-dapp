// Перевіряє, що покриття рядків і гілок >= 90 % (читає coverage/lcov.info, який створює `hardhat coverage`).
const fs = require("fs");
const THRESHOLD = 90;

const lcov = fs.readFileSync("coverage/lcov.info", "utf8");
let LF = 0, LH = 0, BRF = 0, BRH = 0;
for (const line of lcov.split("\n")) {
  const [k, v] = line.trim().split(":");
  const n = Number(v);
  if (k === "LF") LF += n;
  else if (k === "LH") LH += n;
  else if (k === "BRF") BRF += n;
  else if (k === "BRH") BRH += n;
}
const lines = LF ? (LH / LF) * 100 : 100;
const branches = BRF ? (BRH / BRF) * 100 : 100;
console.log(`\nПокриття рядків: ${lines.toFixed(2)} % (${LH}/${LF})`);
console.log(`Покриття гілок:  ${branches.toFixed(2)} % (${BRH}/${BRF})`);
if (lines < THRESHOLD || branches < THRESHOLD) {
  console.error(`✖ Нижче порогу ${THRESHOLD} %`);
  process.exit(1);
}
console.log(`✔ Не нижче ${THRESHOLD} %`);
