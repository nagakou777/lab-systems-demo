// 架空のメンバーと、ここ2週間の打刻。いつ開いても「今日、3人が居る」形になる。実在の人の名前を足さない。
const HOUR = 3600e3, DAY = 24 * HOUR;
const MEMBERS = [["見本 一郎", "IN", 2], ["例田 花子", "AWAY", 0.4], ["試験 健", "DARKROOM", 1], ["仮名 太郎", "OUT", 0], ["架空 美咲", "OUT", 0]];

// 1人目は、次の朝4時に「12時間以上たった」になる時刻に入室したことにする（いつ開いても、朝4時の場面で1人は退室になる）
const toFour = (now) => { const h = ((now + 9 * HOUR) % DAY) / HOUR; return h < 4 ? 4 - h : 28 - h; };

export async function seed(pool, at) {
  const now = Math.floor(at / 1000) * 1000;
  MEMBERS[0][2] = Math.max(2, 12.5 - toFour(now));
  for (const [i, [name, status, ago]] of MEMBERS.entries()) {
    const [{ insertId: id }] = await pool.query("INSERT INTO users (name, current_status, last_updated_at) VALUES (?, ?, ?)", [name, status, new Date(now - ago * HOUR)]);
    const logs = [];
    for (let d = 14; d >= 1; d--) {
      if ((i * 7 + d * 3) % 4 === 0) continue;   // 来ない日
      const noon = new Date(now - d * DAY);
      noon.setHours(12, 0, 0, 0);
      logs.push([id, "IN", "USER", new Date(noon.getTime() - (2 + (i + d) % 2) * HOUR)], [id, "OUT", "USER", new Date(noon.getTime() + (5 + (i + d) % 3) * HOUR)]);
    }
    if (status !== "OUT") logs.push([id, "IN", "USER", new Date(now - (ago + 0.5) * HOUR)]);
    if (status !== "OUT" && status !== "IN") logs.push([id, status, "USER", new Date(now - ago * HOUR)]);
    await pool.query("INSERT INTO status_logs (user_id, status, action_by, created_at) VALUES ?", [logs]);
  }
}
