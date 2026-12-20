import fs from "node:fs";
const rows = JSON.parse(fs.readFileSync(0, "utf8"))[0].results;
console.log("BEGIN;");
for (const { body } of rows) {
  const { previousId } = JSON.parse(body);
  if (previousId && !/^[A-Za-z0-9_-]{1,64}$/.test(previousId))
    throw Error("Invalid id");
  console.log(
    previousId
      ? "INSERT INTO commands(id,expires,done) VALUES('" +
          previousId +
          "',0,true) ON CONFLICT DO NOTHING;"
      : "INSERT INTO events(body) VALUES(convert_from(decode('" +
          Buffer.from(body).toString("hex") +
          "','hex'),'UTF8')::jsonb) ON CONFLICT DO NOTHING;",
  );
}
console.log("COMMIT;");
