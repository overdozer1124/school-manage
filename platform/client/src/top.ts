/**
 * The top page's sample screens (Issue #368): the staff month table
 * and a week of the timetable, drawn from the made-up data below, and
 * the two things a visitor can press — a column's explanation, and
 * the move that clears an overlap. Plain DOM code: the page carries
 * no framework.
 *
 * What the samples show was checked against the real screens. When
 * those change (a column's marks, the order of the tabs, what the
 * timetable counts as 授業 and 衝突), change the samples with them.
 */

// Nothing to export: this only makes the file a module, which the
// tests import.
export {};

type Child = Node | string;

function el(tag: string, className = "", ...children: Child[]): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function byId(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} is missing from top.html`);
  return node;
}

/* ---- The staff month table ---- */

/** Column name, width, heading size in px. */
const COLUMNS: readonly (readonly [string, string, number])[] = [
  ["2026年度 12月", "5.4%", 11],
  ["行事", "19%", 15],
  ["職員動静", "25%", 15],
  ["休暇", "14.4%", 15],
  ["〆切", "6.4%", 14],
  ["日番", "4.6%", 13],
  ["給食", "2.8%", 12],
  ["清掃", "2.8%", 12],
  ["部活動", "2.8%", 12],
  ["下校時刻", "8.6%", 13],
  ["スクールバス", "8.4%", 11.5],
];
const UPRIGHT = ["給食", "清掃", "部活動"];

/** A button's name, the columns it colours, and what they hold. */
const PARTS: readonly (readonly [string, readonly string[], string])[] = [
  ["行事", ["行事"], "行事や会議を、時刻つきで日付ごとに並べます。"],
  ["職員動静", ["職員動静"], "出張や研修で、誰がいつどこへ行くのかがわかります。"],
  ["休暇・〆切", ["休暇", "〆切"], "先生の休暇と、提出物などの締め切りをまとめます。"],
  ["日番", ["日番"], "その日の当番の先生がひと目でわかります。"],
  [
    "給食・清掃・部活動",
    ["給食", "清掃", "部活動"],
    "給食と清掃があるかないかは○と×で、部活動は「練」（練習）や「休」などの一文字で確かめられます。",
  ],
  [
    "下校・スクールバス",
    ["下校時刻", "スクールバス"],
    "学年ごとの下校時刻と、バスの便の時刻が並びます。",
  ],
];
const NO_PART_TEXT = "見たい項目を押すと、その列に色がつきます。";

/** Day, weekday, then one text per column of COLUMNS. In the first
 *  three, "|" parts the entries and [ ] holds a name. */
const DAYS: readonly (readonly [number, string, ...string[]])[] = [
  [
    1,
    "火",
    "08:10〜 職朝|13:45〜15:35 ５６限コース総合|SC来校日|定時退校日",
    "09:30〜12:30 [高橋] 校内研修推進リーダー研修（研修センター）|[原田] 防火管理者講習会1日目",
    "14:40〜 [青木] 年休2h",
    "",
    "上野",
    "○",
    "○",
    "練",
    "1年 14:40\n2～6年 15:35\n7～9年 17:30",
    "①便 14:50\n②便 15:50\n③便 17:35",
  ],
  [
    2,
    "水",
    "14:30〜15:00 委員会|15:30〜 校務分掌部会|17:00〜 ６年保護者懇談|定時退校日",
    "[原田] 防火管理者講習会2日目",
    "[小林] 年休1日",
    "",
    "石田",
    "○",
    "×",
    "休",
    "1～4年 14:20\n5～9年 15:10",
    "①便 14:20\n②便 15:15",
  ],
  [
    3,
    "木",
    "13:45〜15:35 支援員来校|9年：実力テスト②|廃棄物収集日",
    "08:40〜16:40 [平井] 献立作成会（市民会館）|09:30〜16:30 [江口] 中堅教員研修",
    "",
    "",
    "久保",
    "○",
    "○",
    "練",
    "1～3年 14:40\n4～6年 15:35\n7～9年 17:30",
    "①便 14:50\n②便 15:50\n③便 17:35",
  ],
  [
    4,
    "金",
    "08:10〜 職朝|１２年給食後下校|３年学年行事　５６限",
    "13:10〜16:00 [前田・青木] 授業研究会|13:30〜 [石田] 学習指導研修",
    "[西田] 年休1日",
    "評価資料",
    "江口",
    "○",
    "○",
    "練",
    "1・2年 13:10\n3～6年 15:35\n7～9年 17:30",
    "①便 13:15\n②便 15:50\n③便 17:35",
  ],
  [5, "土", "", "", "", "", "", "", "", "", "", ""],
  [6, "日", "地域バレーボール大会のため講堂使用", "", "", "", "", "", "", "", "", ""],
  [
    7,
    "月",
    "09:10〜11:40 学校視察|２限公開授業|成績交換",
    "15:00〜16:30 [藤本] 事務運営検討会（市民会館）",
    "08:10〜 [千葉] 年休1h",
    "",
    "加藤",
    "○",
    "×",
    "練",
    "1・2年 14:20\n3～6年 15:15\n7～9年 17:30",
    "①便 14:30\n②便 15:30\n③便 17:35",
  ],
];

/** The tables in the order the schedule lists them, then the months. */
const TABLE_TABS = [
  "職員用月表",
  "保護者用月表",
  "生徒用月表",
  "職員用カレンダー",
  "職員用年間表",
  "職員用週表（2週間）",
];
const MONTH_TABS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3].map((month) => `${month}月`);

function entry(text: string): HTMLElement {
  const [, time, who, title = ""] =
    /^(\d\d:\d\d〜(?:\d\d:\d\d)?)?\s*(?:\[(.+?)\])?\s*(.*)$/.exec(text) ?? [];
  const row = el("div", "entry");
  if (time) row.append(el("span", "time", time));
  if (who) row.append(el("span", "who", who));
  row.append(el("span", "", title));
  return row;
}

function monthSide(): HTMLElement {
  const item = (label: string, count?: number) => {
    const node = el("span", "item", label);
    if (count) node.append(el("b", "count", String(count)));
    return node;
  };
  const side = el(
    "div",
    "month-side",
    el("b", "school", "見本市立", el("br"), "みほん学園"),
    el("span", "", "期間"),
    el("span", "period", "2026年度", el("i", "", "◀"), el("b", "", "12月"), el("i", "", "▶")),
    el("span", "", "今日"),
    item("当番・競合", 1),
    item("確認待ち", 3),
    item("発行・印刷"),
    item("設定"),
    item("所属の管理"),
    el("span", "foot first", "表の表示調整"),
    el("span", "foot", "常に出す"),
    el("span", "foot", "並びを変える"),
  );
  side.setAttribute("aria-hidden", "true");
  return side;
}

function monthTable(): HTMLElement {
  const headRow = el("tr");
  for (const [name, width, size] of COLUMNS) {
    const th = el("th", "", el("span", UPRIGHT.includes(name) ? "upright" : "", name));
    th.setAttribute("scope", "col");
    th.dataset.column = name;
    th.style.width = width;
    th.style.fontSize = `${size}px`;
    headRow.append(th);
  }
  const body = el("tbody");
  for (const [day, weekday, ...texts] of DAYS) {
    const row = el("tr", weekday === "土" ? "saturday" : weekday === "日" ? "sunday" : "");
    const th = el("th", "", `${day}\u3000${weekday}`);
    th.setAttribute("scope", "row");
    row.append(th);
    texts.forEach((text, i) => {
      const name = COLUMNS[i + 1]?.[0] ?? "";
      const td = el("td");
      if (i < 3) {
        td.className = name === "休暇" ? "entries leave" : "entries";
        if (text) td.append(...text.split("|").map(entry));
      } else {
        if (UPRIGHT.includes(name)) td.className = "mark";
        td.textContent = text;
      }
      td.dataset.column = name;
      row.append(td);
    });
    body.append(row);
  }
  return el("table", "", el("caption", "", "職員用月表の表示例"), el("thead", "", headRow), body);
}

function drawMonth(): void {
  const tabs = el(
    "div",
    "month-tabs",
    ...[...TABLE_TABS, ...MONTH_TABS].map((name) =>
      el("span", name === "職員用月表" || name === "12月" ? "on" : "", name),
    ),
  );
  tabs.setAttribute("aria-hidden", "true");
  const screen = byId("month-sample");
  screen.replaceChildren(monthSide(), el("div", "month-main", monthTable(), tabs));

  // One explanation at a time; pressing it again puts it away.
  let current: string | null = null;
  const buttons = PARTS.map(([name]) => {
    const button = el("button", "", name) as HTMLButtonElement;
    button.type = "button";
    button.addEventListener("click", () => {
      current = current === name ? null : name;
      show();
    });
    return button;
  });
  const show = () => {
    const part = PARTS.find(([name]) => name === current);
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(button.textContent === current));
    }
    for (const cell of screen.querySelectorAll<HTMLElement>("[data-column]")) {
      cell.classList.toggle("lit", part?.[1].includes(cell.dataset.column ?? "") ?? false);
    }
    byId("column-text").textContent = part?.[2] ?? NO_PART_TEXT;
  };
  byId("column-buttons").replaceChildren(...buttons);
  show();
}

/* ---- A week of the timetable ---- */

/**
 * Class, its teacher, and the week: days part at "|", lessons at a
 * space, and a lesson is subject/teacher/marks. "-" is an empty
 * period. Marks: * an exchange lesson （交）, = two periods running,
 * +name a covering teacher （補）, ! overlapping.
 */
const CLASSES: readonly (readonly [string, string, string])[] = [
  [
    "1",
    "青木",
    "算数/青木 国語/青木 図工/青木/= 国語/青木 -|国語/青木 体育/西田/! 生活/青木/= 算数/青木 -|国語/青木 算数/青木 音楽/原田 国語/青木 学活/青木|国語/青木 体育/西田 音楽/原田 算数/青木 道徳/青木 -|国語/青木 生活/青木 算数/青木 書硬/藤本 国語/青木 -",
  ],
  [
    "2",
    "石田",
    "算数/石田 国語/石田 音楽/原田/* 道徳/石田 国語/石田 -|国語/石田 算数/石田 生活/西田/*= 体育/石田/* 音楽/原田/*|算数/石田 国語/石田 図工/西田/*= 学活/石田|国語/石田 算数/石田 国語/石田 道徳/石田 体育/石田/* -|生活/西田/* 書硬/藤本/* 体育/石田/* 算数/石田 国語/石田 -",
  ],
  [
    "3",
    "上野",
    "国語/上野 総合/上野/* 算数/上野 道徳/上野 体育/野村/* 国語/上野|国語/上野 算数/上野 図工/平井/*= 国語/上野 総合/上野/*|算数/上野 社会/西田/* 国語/上野 外活/石田/* 学活/上野/*|理科/原田/* 書毛/藤本 国語/上野 体育/野村/* 総合/上野/* -|国語/上野 体育/野村/* 算数/上野 音楽/西田/* 理科/原田/* 算数/上野",
  ],
  [
    "4",
    "江口",
    "国語/江口 算数/江口 国語/江口 体育/野村 道徳/江口 音楽/江口|算数/江口 書毛/藤本 体育/野村 国語/江口 算数/江口 総合/江口|音楽/江口 算数/江口 外活/石田 国語/江口 学活/江口|算数/江口 国語/江口 理科/前田 算数/江口 国語/江口 道徳/江口|体育/野村 国語/江口 社会/西田 国語/江口 算数/江口 総合/江口",
  ],
  [
    "5",
    "大川",
    "算数/大川 理科/前田 体育/大川/* 国語/大川 英語/加藤 社会/前田|算数/大川 書毛/西田/! 国語/大川 社会/前田 総合/大川/*=|音楽/原田 体育/大川/* 社会/前田 算数/大川 道徳/大川|国語/大川 算数/大川 図工/平井/*= 委員会/教師/*=|社会/前田 音楽/原田/* 算数/大川 英語/加藤 理科/前田 家庭/大川/*",
  ],
  [
    "6",
    "加藤",
    "国語/加藤 算数/加藤 社会/坂本 英語/加藤 家庭/大川/=|国語/加藤 理科/前田 音楽/原田 算数/上野 総合/加藤/=|国語/加藤 算数/上野 道徳/加藤 社会/坂本 学活/加藤|国語/加藤 算数/上野 体育/加藤 図工/西田 委員会/教師/*=|音楽/原田 書毛/西田 英語/加藤 算数/上野 社会/坂本 体育/加藤",
  ],
  [
    "な1",
    "久保",
    "自立/久保/+小林 総合/上野/* 算数/久保 道徳/前田 体育/野村/* 国語/久保|国語/前田 算数/久保 図工/平井/*= 国語/久保/+西田 総合/上野/*|算数/前田 社会/西田/* 国語/久保/+大川 外活/石田/* 学活/上野/*|理科/原田/* 自立/久保/+小林 書毛/西田 体育/野村/* 総合/上野/* -|国語/久保 体育/野村/* 算数/前田 音楽/西田/* 理科/原田/* 国語/前田",
  ],
  [
    "7",
    "坂本",
    "理科/高橋/* 国語/清水 数学/森 家庭/藤本/* 道徳/坂本/* 社会/坂本/*|数学/森 英語/加藤 社会/坂本/* 体育/野村/* 総合/坂本/*=|国語/清水 家庭/藤本/* 体育/野村/* 英語/加藤 学活/坂本|数学/森 国語/清水 音楽/江口/* 理科/高橋/* 委員会/教師/*=|理科/高橋/* 数学/森 美術/平井/* 道徳/坂本/* 英語/加藤 体育/野村/*",
  ],
  [
    "8",
    "清水",
    "社会/坂本/* 理科/高橋/* 英語/岡 道徳/清水 数学/森 国語/清水|体育/野村/* 国語/清水 家庭/藤本/* 数学/森 理科/高橋/* 英語/岡|家庭/藤本/* 英語/岡 数学/森 体育/野村/* 学活/清水|英語/岡 理科/高橋/* 社会/坂本/* 国語/清水 委員会/教師/*=|社会/坂本/* 美術/平井/* 音楽/江口/* 理科/高橋/* 体育/野村/* 国語/清水",
  ],
  [
    "9",
    "高橋",
    "数学/森 家庭/藤本/* 国語/清水 英語/岡/* 理科/高橋/* 体育/野村/*|英語/岡/* 社会/坂本/* 音楽/江口/* 理科/高橋/* 数学/森 国語/清水|社会/坂本/* 体育/野村/* 美術/平井/* 数学/森 学活/高橋|社会/坂本/* 体育/野村/* 数学/森 英語/岡/* 委員会/教師/*=|英語/岡/* 社会/坂本/* 理科/高橋/* 国語/清水 総合/高橋、森/*=",
  ],
];
const WEEKDAYS = ["月", "火", "水", "木", "金"];
const PERIODS = [6, 6, 5, 6, 6];
/** The grid column each day starts at. */
const DAY_START = [2, 8, 14, 19, 25];
const WEEKS = [
  "第32週12月21日～12月25日",
  "第31週12月14日～12月18日",
  "第30週12月7日～12月11日",
  "第29週11月30日～12月4日",
  "第28週11月23日～11月27日",
];

function tint(subject: string): string {
  if (/国語|書/.test(subject)) return "#f6e0e0";
  if (/算数|数学|体育|委員会/.test(subject)) return "#dfe9f8";
  if (/理科|図工|家庭|道徳|美術/.test(subject)) return "#e0efe4";
  if (/英語|外活|音楽/.test(subject)) return "#ebe3f6";
  if (/自立/.test(subject)) return "#eceaf2";
  return "#fbf0cc";
}

function place(node: HTMLElement, row: number, column: string): HTMLElement {
  node.style.gridRow = String(row);
  node.style.gridColumn = column;
  return node;
}

function weekGrid(): { grid: HTMLElement; lessons: number } {
  const grid = el("div", "week-grid", el("div", "corner", "学級"));
  WEEKDAYS.forEach((weekday, d) => {
    const start = DAY_START[d] ?? 0;
    const periods = PERIODS[d] ?? 0;
    const day = el("div", "day", `12月${7 + d}日（${weekday}）`);
    grid.append(place(day, 1, `${start} / span ${periods}`));
    for (let i = 0; i < periods; i += 1) {
      grid.append(place(el("div", i ? "hour" : "hour first", String(i + 1)), 2, `${start + i}`));
    }
  });

  // 授業 counts as the timetable does: every period is a lesson, and
  // an exchange lesson is one however many classes' rows show it.
  const lessons = new Set<string>();
  CLASSES.forEach(([name, homeroom, week], r) => {
    const heading = el("div", "class", el("b", "", name), el("span", "", homeroom));
    if (!/^\d/.test(name)) heading.classList.add("support");
    grid.append(place(heading, r + 3, "1"));
    week.split("|").forEach((day, d) => {
      let period = 0;
      for (const token of day.split(" ")) {
        const [subject = "", teacher = "", marks = ""] = token.split("/");
        const span = marks.includes("=") ? 2 : 1;
        const cell = el("div", period ? "cell" : "cell first");
        cell.dataset.slot = `${name}/${WEEKDAYS[d]}${period + 1}`;
        if (subject !== "-") {
          cell.style.background = tint(subject);
          if (marks.includes("!")) cell.classList.add("clash");
          else if (span > 1) cell.classList.add("double");
          const exchange = marks.includes("*");
          const title = el("span", "subject");
          title.append(el("b", subject.length > 2 && span < 2 ? "long" : "", subject));
          if (exchange) title.append(el("span", "exchange", "交"));
          cell.append(title, el("span", "teacher", teacher));
          const cover = marks.split("+")[1];
          if (cover) cell.append(el("span", "cover", el("b", "", "補"), cover));
          for (let i = 0; i < span; i += 1) {
            lessons.add([d, period + i, subject, teacher, exchange ? "" : name].join("/"));
          }
        }
        const start = (DAY_START[d] ?? 0) + period;
        grid.append(place(cell, r + 3, `${start} / span ${span}`));
        period += span;
      }
    });
  });
  return { grid, lessons: lessons.size };
}

function drawWeek(): void {
  const nav = el(
    "div",
    "week-nav",
    el("span", "official", "公式"),
    el("b", "", "時間割"),
    el("span", "on", "時間割"),
    ...["時間割管理", "マスタ", "年間行事", "指導計画", "学校設定"].map((name) =>
      el("span", "link", name),
    ),
  );
  const tabs = el(
    "div",
    "week-tabs",
    el("span", "", "ベース"),
    el("span", "on", "週版"),
    el("span", "month", "全月"),
    ...WEEKS.map((week, i) => el("span", i === 2 ? "week on" : "week", week)),
  );

  const { grid, lessons } = weekGrid();
  const clashes = el("b");
  const clashStat = el("span", "stat clashes", "衝突 ", clashes);
  const tools = el(
    "div",
    "week-tools",
    el("span", "tool view", "学級（通常+特支）"),
    el("span", "tool", "並び: 前期／後期"),
    el("span", "tool", "フィルター"),
    el("span", "tool group", "編集 印刷 時間割変更 コマ操作 コマ入替"),
    el("span", "lessons", "授業 ", el("b", "", String(lessons))),
    clashStat,
    el("span", "stat unplaced", "未配置 ", el("b", "", "0")),
  );
  byId("week-sample").replaceChildren(nav, tools, grid, tabs);

  // The button moves 1年's 体育 from Tuesday 2 to Tuesday 6, and back.
  // The cells stay in place so that their colours fade over.
  const cellAt = (slot: string) => {
    const cell = grid.querySelector<HTMLElement>(`[data-slot="${slot}"]`);
    if (!cell) throw new Error(`no lesson at ${slot}`);
    return cell;
  };
  const before = cellAt("1/火2");
  const after = cellAt("1/火6");
  const other = cellAt("5/火2");
  const lesson = [...before.childNodes];
  const colour = before.style.background;

  let fixed = false;
  const show = () => {
    (fixed ? after : before).append(...lesson);
    before.style.background = fixed ? "" : colour;
    after.style.background = fixed ? colour : "";
    before.classList.toggle("clash", !fixed);
    other.classList.toggle("clash", !fixed);
    after.classList.toggle("moved", fixed);
    // One teacher in two places at one time is one 衝突.
    clashes.textContent = fixed ? "0" : "1";
    clashStat.classList.toggle("some", !fixed);
    byId("overlap").classList.toggle("fixed", fixed);
    byId("overlap-text").textContent = fixed
      ? "重なりがなくなりました。1年の体育は火曜6限に移りました。"
      : "火曜2限、西田先生が1年と5年で重なっています。";
    byId("overlap-button").textContent = fixed ? "元に戻す" : "1年の体育を火曜6限へ移す";
  };
  byId("overlap-button").addEventListener("click", () => {
    fixed = !fixed;
    show();
  });
  show();
}

/* ---- Fitting the samples to the page ---- */

function fit(): void {
  const width = document.documentElement.clientWidth;
  const zoom = (room: number, full: number) =>
    String(Math.max(0.6, Math.min(1, (width - room) / full)));
  byId("month-sample").style.setProperty("--zoom", zoom(84, 1160));
  byId("week-sample").style.setProperty("--zoom", zoom(42, 1220));
}

drawMonth();
drawWeek();
fit();
window.addEventListener("resize", fit);
