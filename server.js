// Chạy: node server.js  (Node 18 trở lên, không cần cài thư viện)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const PASS = process.env.ADMIN_PASS || crypto.randomBytes(5).toString('hex');
const FILE = path.join(__dirname, 'data.json');
const uid = () => crypto.randomBytes(8).toString('hex');
const pin6 = () => String(crypto.randomInt(100000, 1000000));
const COLS = ['classes', 'students', 'questions', 'exams', 'attempts', 'courses', 'contents', 'folders', 'banks', 'docs'];

// Có 2 biến UPSTASH_... thì lưu dữ liệu trên Upstash, không thì lưu vào data.json
const URL_ = process.env.UPSTASH_REDIS_REST_URL, KEY = process.env.UPSTASH_REDIS_REST_TOKEN;
async function redis(cmd) {
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: 'Bearer ' + KEY }, body: JSON.stringify(cmd), signal: AbortSignal.timeout(15000) });
  const j = await r.json(); if (!r.ok || j.error) throw Error('Upstash: ' + (j.error || r.status));
  return j.result;
}
let db = { sessions: {} };
async function load() {
  // Đọc lỗi thì dừng hẳn, để không ghi đè dữ liệu cũ bằng dữ liệu trống
  const raw = URL_ ? await redis(['GET', 'sudb']) : fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8') : null;
  if (raw) { db = JSON.parse(raw); db.folders ||= []; db.banks ||= []; db.docs ||= []; return; }
  COLS.forEach(c => db[c] = []);
  [['Ai lãnh đạo trận Bạch Đằng năm 938?', 'Ngô Quyền', 'Lê Hoàn', 'Trần Hưng Đạo', 'Lý Thường Kiệt'],
   ['Lý Công Uẩn dời đô ra Thăng Long năm nào?', '1010', '968', '1054', '1225'],
   ['Người lãnh đạo khởi nghĩa Lam Sơn là ai?', 'Lê Lợi', 'Quang Trung', 'Mai Thúc Loan', 'Phùng Hưng'],
   ['Tuyên ngôn Độc lập được đọc vào ngày nào?', '2/9/1945', '19/8/1945', '30/4/1975', '7/5/1954'],
   ['Chiến dịch Điện Biên Phủ thắng lợi ngày nào?', '7/5/1954', '21/7/1954', '22/12/1944', '27/1/1973']
  ].forEach(([text, ...options]) => db.questions.push({ id: uid(), topic: 'Lịch sử Việt Nam', text, options, answer: 0 }));
}
async function write() {
  const json = JSON.stringify(db);
  if (URL_) return redis(['SET', 'sudb', json]);
  fs.writeFileSync(FILE + '.tmp', json); fs.renameSync(FILE + '.tmp', FILE);
}
let timer, chain = Promise.resolve();
const flush = () => chain = chain.then(write).catch(e => { console.error(e.message); save(); });
const save = () => { if (!timer) timer = setTimeout(() => { timer = null; flush(); }, 2000); };
['SIGINT', 'SIGTERM'].forEach(s => process.on(s, async () => { await flush(); process.exit(); }));

const need = (ok, msg) => { if (!ok) throw Error(msg); };
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = (topic, n, mc) => shuffle(db.questions.filter(q => (!topic || q.topic === topic) && !(mc && q.type === 'tf'))).slice(0, n);
const fails = {};
function guard(key, ok, msg) {
  const f = fails[key] && Date.now() - fails[key].t < 60000 ? fails[key] : { n: 0, t: Date.now() };
  need(f.n < 8, 'Sai quá nhiều lần, hãy chờ 1 phút');
  if (!ok) { f.n++; fails[key] = f; need(false, msg); }
}
const rooms = {};
function liveView(r, sid) {
  const q = r.qs[r.i], left = q ? Math.max(0, Math.ceil(r.sec - (Date.now() - r.t0) / 1000)) : 0;
  const me = r.players[sid];
  return {
    pin: r.pin, i: r.i, total: r.qs.length, left, count: Object.keys(r.players).length,
    q: q && { text: q.text, options: q.options, answer: left ? null : q.answer },
    answered: !!me && me.last === r.i, score: me ? me.score : 0,
    top: left ? [] : Object.values(r.players).sort((a, b) => b.score - a.score).slice(0, 10).map(p => ({ name: p.name, score: p.score }))
  };
}

const nm = n => String(n ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').slice(0, 60);
const hash = (cid, p) => crypto.createHash('sha256').update(cid + p).digest('hex');
function parseText(text) {
  return String(text).normalize('NFC').split(/^\s*Câu\s*\d+\s*[:.]/im).map((block, k) => {
    const tf = k && parseTF(block); if (tf) return { no: k, ...tf };
    const options = [], head = []; let answer = -1, marks = 0;
    block.split('\n').map(l => l.trim()).filter(Boolean).forEach(l => {
      const parts = /^\*?\s*A\s*[.)]/.test(l) ? l.split(/(?:\t|\s{2,})\s*(?=\*?\s*[BCD]\s*[.)])/) : [l];
      parts.forEach(p => {
        const m = p.trim().match(/^(\*?)\s*[A-D]\s*[.)]\s*(.+)/);
        if (m) { if (m[1]) { answer = options.length; marks++; } options.push(m[2].trim()); }
        else if (!options.length) head.push(p);
      });
    });
    return { no: k, text: head.join(' '), options, answer: marks === 1 ? answer : -1 };
  }).slice(1);
}
// Câu Đúng/Sai: các ý a) b) c) d); ý được đánh dấu (hoặc ghi (Đ)) là Đúng
function parseTF(block) {
  const options = [], head = [], answer = []; let key = '', marked = 0;
  block.split('\n').map(l => l.trim()).filter(Boolean).forEach(l => {
    const k = l.match(/^Đáp án\s*:?\s*([ĐDS](?:[\s,;-]*[ĐDS]){3})\s*$/i);
    if (k) { key = k[1].toUpperCase().replace(/[^ĐDS]/g, ''); return; }
    const parts = /^\*?\s*a\s*\)/.test(l) ? l.split(/(?:\t|\s{2,})\s*(?=\*?\s*[bcd]\s*\))/) : [l];
    parts.forEach(p => {
      const m = p.trim().match(/^(\*?)\s*[a-d]\s*\)\s*(.+)/);
      if (m) {
        const tag = m[2].match(/\s*\((Đ|S|Đúng|Sai)\)\s*$/i);
        if (m[1] || tag) marked++;
        options.push((tag ? m[2].slice(0, tag.index) : m[2]).trim());
        answer.push(tag ? /^Đ/i.test(tag[1]) : !!m[1]);
      } else if (!options.length) head.push(p);
    });
  });
  if (options.length < 2) return null;
  return { type: 'tf', text: head.join(' '), options, answer: key ? [...key].map(c => c !== 'S') : marked ? answer : options.map(() => null) };
}
const validQ = q => q.text && q.options?.length >= 2 && (q.type === 'tf'
  ? q.options.length === 4 && q.answer?.length === 4 && q.answer.every(x => typeof x === 'boolean') && q.options.every(Boolean)
  : !!q.options[q.answer]);

const teacher = {
  importStudents({ classId, list }) {
    let added = 0, updated = 0;
    const same = (a, b) => nm(a).toLowerCase() === nm(b).toLowerCase();
    const rows = (list || []).filter(r => nm(r.name));
    need(rows.every(r => nm(r.lop) || db.classes.some(c => c.id === classId)), 'Hãy điền cột Lớp hoặc chọn lớp');
    for (const r of rows) {
      let c = nm(r.lop) ? db.classes.find(c => same(c.name, r.lop)) : db.classes.find(c => c.id === classId);
      if (!c) { c = { id: uid(), name: nm(r.lop), code: pin6() }; db.classes.push(c); }
      const name = nm(r.name), sbd = nm(r.sbd), mine = db.students.filter(s => s.classId === c.id);
      let s = sbd ? mine.find(s => s.sbd === sbd) || mine.find(s => !s.sbd && same(s.name, name)) : mine.find(s => same(s.name, name));
      if (s) updated++; else { s = { id: uid(), classId: c.id, at: Date.now() }; db.students.push(s); added++; }
      Object.assign(s, { name, sbd: sbd || s.sbd || '', phone: nm(r.phone) || s.phone || '', email: nm(r.email) || s.email || '' });
    }
    save(); return { added, updated };
  },
  parse({ text, rows }) {
    const qs = (rows || parseText(text)).map(({ type, text, options, answer, topic }) => ({ type, text, options, answer, topic }));
    need(qs.length, 'Không tìm thấy câu nào. Mỗi câu phải bắt đầu bằng "Câu 1:"');
    return { qs };
  },
  importQuestions({ text, rows, topic, exam }) {
    const all = rows || parseText(text), bad = [], good = [];
    all.forEach((q, k) => {
      if (validQ(q)) good.push({ id: uid(), type: q.type, topic: q.topic || topic || 'Chung', text: q.text, options: q.options, answer: q.answer });
      else bad.push(q.no || k + 1);
    });
    need(good.length, 'Không đọc được câu nào. Kiểm tra mẫu file và đáp án đúng');
    if (exam) {
      need(!bad.length, 'Chưa tạo đề. Cần sửa câu thứ: ' + bad.join(', '));
      need(db.classes.some(c => c.id === exam.classId), 'Hãy tạo và chọn lớp');
      db.exams.push({ ...exam, id: uid(), at: Date.now(), qs: good });
    }
    db.questions.push(...good); save();
    return { n: good.length, bad };
  },
  data: () => ({ ...db, sessions: undefined, students: db.students.map(({ secret, ...s }) => s) }),
  add({ col, item }) {
    need(['classes', 'questions', 'exams', 'courses', 'contents', 'folders', 'banks', 'docs'].includes(col), 'Mục không hợp lệ');
    const x = { ...item, id: uid() };
    if (col === 'docs') need(x.title && x.body && x.body.length <= 150000, 'Tài liệu trống hoặc quá dài (tối đa 150.000 ký tự)');
    if (col === 'banks') { x.name = nm(x.name); need(x.name && !db.banks.some(b => b.name === x.name), 'Tên ngân hàng trống hoặc đã có'); }
    if (col === 'classes') x.code = pin6();
    if (col === 'questions') need(x.text && x.options?.length >= 2 && x.options[x.answer] !== undefined, 'Câu hỏi thiếu nội dung hoặc đáp án');
    if (col === 'exams') {
      x.at = Date.now();
      x.qs = pick(x.topic, +x.n || 10);
      need(x.qs.length, 'Ngân hàng chưa có câu hỏi phù hợp');
      need(db.classes.some(c => c.id === x.classId), 'Hãy tạo và chọn lớp');
    }
    db[col].push(x); save();
  },
  studentUpdate({ id, name, sbd, phone, email }) {
    const s = db.students.find(s => s.id === id); need(s && nm(name), 'Không tìm thấy học sinh');
    Object.assign(s, { name: nm(name), sbd: nm(sbd), phone: nm(phone), email: nm(email) }); save();
  },
  classUpdate({ id, name, year, post }) {
    const c = db.classes.find(c => c.id === id); need(c, 'Không tìm thấy lớp');
    if (name) c.name = nm(name);
    if (year) c.year = nm(year);
    if (post) (c.news ||= []).unshift({ text: String(post).slice(0, 2000), at: Date.now() });
    save();
  },
  note({ id, text }) {
    const a = db.attempts.find(a => a.id === id); need(a, 'Không tìm thấy bài làm');
    a.note = String(text || '').slice(0, 500); save();
  },
  redo({ id }) {
    const a = db.attempts.find(a => a.id === id); need(a, 'Không tìm thấy bài làm');
    // giữ lại số lần đã thi
    a.redo = true; save();
  },
  paper({ id, sbd, mc, tf }) {
    const e = db.exams.find(e => e.id === id); need(e, 'Không tìm thấy đề');
    const bare = x => String(x || '').trim().replace(/^0+/, ''), classes = [e.classId, ...(e.more || [])];
    const list = db.students.filter(s => classes.includes(s.classId) && bare(sbd) && bare(s.sbd) === bare(sbd));
    need(list.length === 1, list.length ? 'Số báo danh bị trùng giữa các lớp' : 'Không có học sinh số báo danh ' + sbd);
    const parts = String(tf || '').toUpperCase().replace(/\s/g, ''), answers = {};
    e.qs.filter(q => q.type !== 'tf').forEach((q, i) => { const k = 'ABCD'.indexOf(String(mc || '').toUpperCase()[i] || '?'); if (k >= 0) answers[q.id] = k; });
    e.qs.filter(q => q.type === 'tf').forEach((q, i) => answers[q.id] = [0, 1, 2, 3].map(j => ({ 'Đ': true, S: false })[parts[i * 4 + j]] ?? null));
    const me = list[0], old = db.attempts.find(a => a.exam === id && a.student === me.id), now = Date.now();
    const order = e.qs.map(q => q.id), score = grade(e, order, answers);
    db.attempts = db.attempts.filter(a => a !== old);
    db.attempts.push({ id: uid(), n: old?.n || 1, exam: id, student: me.id, order, opts: {}, answers, score, start: now, done: now, paper: true, note: old?.note });
    save(); return { name: me.name, score };
  },
  work({ id }) {
    const a = db.attempts.find(a => a.id === id && a.done), e = a && db.exams.find(e => e.id === a.exam); need(e, 'Chưa có bài làm');
    return result({ ...e, cfg: { showScore: 'done', showKey: 'done' } }, a);
  },
  examSave({ id, title, minutes, closed, classId, more, cfg, pts }) {
    const e = db.exams.find(e => e.id === id); need(e && title && db.classes.some(c => c.id === classId), 'Thiếu tên đề hoặc lớp');
    Object.assign(e, { title, minutes: +minutes || 0, closed: !!closed, classId, more, cfg, pts }); save();
  },
  examUpdate({ ids, title, folder, closed, minutes }) {
    db.exams.filter(e => ids?.includes(e.id)).forEach(e => {
      if (title) e.title = String(title).slice(0, 150);
      if (folder !== undefined) e.folder = folder;
      if (closed !== undefined) e.closed = !!closed;
      if (+minutes > 0) e.minutes = +minutes;
    });
    save();
  },
  examClasses({ id, add, remove }) {
    const e = db.exams.find(e => e.id === id); need(e, 'Không tìm thấy đề');
    let l = [e.classId, ...(e.more || [])];
    if (add) { need(db.classes.some(c => c.id === add), 'Không tìm thấy lớp'); if (!l.includes(add)) l.push(add); }
    if (remove) l = l.filter(x => x !== remove);
    need(l.length, 'Đề phải được giao cho ít nhất một lớp');
    [e.classId, ...e.more] = l; save();
  },
  del({ col, id }) {
    need(COLS.includes(col), 'Mục không hợp lệ');
    if (col === 'classes') db.students = db.students.filter(s => s.classId !== id);
    if (col === 'folders') db.exams.forEach(e => { if (e.folder === id) e.folder = ''; });
    db[col] = db[col].filter(x => x.id !== id); save();
  },
  liveNew({ topic, n, sec }) {
    const qs = pick(topic, +n || 10, true); need(qs.length, 'Không có câu hỏi');
    let pin; do pin = pin6(); while (rooms[pin]);
    rooms[pin] = { pin, qs, sec: Math.max(5, +sec || 20), i: -1, t0: 0, players: {} };
    return liveView(rooms[pin]);
  },
  liveState({ pin }) { need(rooms[pin], 'Phòng đã đóng'); return liveView(rooms[pin]); },
  liveNext({ pin }) {
    const r = rooms[pin]; need(r, 'Phòng đã đóng');
    if (r.i < r.qs.length) { r.i++; r.t0 = Date.now(); }
    return liveView(r);
  }
};

const hits = (q, ans) => q.answer.filter((x, i) => ans?.[i] === x).length;
const inClass = (e, cid) => e.classId === cid || !!e.more?.includes(cid);
const conf = e => ({ tries: e.type === 'exam' ? 1 : 0, shufQ: true, shufA: false, showScore: 'done', showKey: 'done', ...e.cfg });
const canSee = (e, me) => { const c = conf(e); return c.who === 'all' || (c.who === 'student' ? !!c.students?.includes(me.id) : inClass(e, me.classId)); };
const allDone = e => (conf(e).close && Date.now() > conf(e).close) || db.students.filter(s => canSee(e, s)).every(s => db.attempts.some(a => a.exam === e.id && a.student === s.id && a.done));
function result(e, a) {
  const c = conf(e), when = m => m === 'done' || (m === 'all' && allDone(e));
  const showKey = when(c.showKey) || (c.showKey === 'score' && a.score >= +c.minScore);
  const review = showKey ? a.order.map(id => e.qs.find(q => q.id === id)).filter(Boolean).map(q => {
    const tf = q.type === 'tf', mine = a.answers?.[q.id] ?? null;
    const ok = tf ? hits(q, mine) === 4 : mine === q.answer;
    return { type: q.type, text: q.text, options: (a.opts?.[q.id] || q.options.map((_, i) => i)).map(i => [i, q.options[i]]), mine, ok, key: !ok && c.hideWrong ? null : q.answer };
  }) : null;
  return { score: when(c.showScore) ? a.score : null, review, note: a.note };
}
// Điểm tính trên các câu có trong đề của học sinh, quy về thang 10
function grade(e, order, answers) {
  let got = 0, max = 0;
  const p = e.pts || {}, mc = +p.mc > 0 ? +p.mc : 0.25, tfp = +p.tf > 0 ? +p.tf : 1, pct = p.pct || [10, 25, 50, 100];
  order.map(i => e.qs.find(q => q.id === i)).filter(Boolean).forEach(q => {
    if (q.type === 'tf') { max += tfp; got += tfp * ([0, ...pct][hits(q, answers[q.id])] || 0) / 100; }
    else { max += mc; if (answers[q.id] === q.answer) got += mc; }
  });
  return Math.round(got / max * 1000) / 100;
}
const student = {
  home(_, me) {
    const mine = x => !x.classId || x.classId === me.classId;
    return {
      name: me.name,
      news: db.classes.find(c => c.id === me.classId)?.news || [],
      exams: db.exams.filter(e => canSee(e, me)).map(e => {
        const c = conf(e), a = db.attempts.find(a => a.exam === e.id && a.student === me.id), done = !!a?.done && !a.redo;
        const r = done ? result(e, a) : {};
        return { id: e.id, title: e.title, type: e.type, closed: e.closed, minutes: e.minutes, n: e.qs.length, done, score: r.score, review: !!r.review, note: a?.note,
          again: done && (!c.tries || (a.n || 1) < c.tries), pw: !!c.password, open: c.open, close: c.close };
      }),
      courses: db.courses.filter(mine), contents: db.contents.filter(mine), docs: db.docs.filter(mine).map(({ id, title }) => ({ id, title }))
    };
  },
  doc({ id }, me) {
    const d = db.docs.find(d => d.id === id && (!d.classId || d.classId === me.classId)); need(d, 'Không tìm thấy tài liệu');
    return d;
  },
  start({ id, pw }, me) {
    const e = db.exams.find(e => e.id === id && canSee(e, me)); need(e, 'Không tìm thấy đề');
    const c = conf(e), now = Date.now();
    let a = db.attempts.find(a => a.exam === id && a.student === me.id);
    need(!e.closed || (a && !a.done), 'Đề đã đóng');
    need(!c.open || now >= c.open, 'Chưa đến giờ làm bài');
    need(!c.close || now <= c.close, 'Đã hết thời gian giao đề');
    let n = a?.n || 1;
    if (a && (a.done || a.redo)) {
      need(a.redo || !c.tries || n < c.tries, 'Bạn đã hết lượt làm đề này');
      need(!c.password || pw === c.password, 'Sai mật khẩu đề thi');
      db.attempts = db.attempts.filter(x => x !== a); a = null; n++;
    }
    if (!a) {
      need(!c.password || pw === c.password, 'Sai mật khẩu đề thi');
      const order = [false, true].flatMap(tf => {
        let l = e.qs.filter(q => (q.type === 'tf') === tf);
        const take = +(tf ? c.takeTF : c.takeMC) || 0;
        if (take && take < l.length) l = shuffle([...l]).slice(0, take).sort((x, y) => e.qs.indexOf(x) - e.qs.indexOf(y));
        return (c.shufQ ? shuffle([...l]) : l).map(q => q.id);
      });
      const opts = {};
      if (c.shufA) e.qs.forEach(q => opts[q.id] = shuffle(q.options.map((_, i) => i)));
      a = { id: uid(), n, exam: id, student: me.id, order, opts, start: now }; db.attempts.push(a); save();
    }
    const ends = [e.minutes > 0 ? a.start + e.minutes * 60000 : 0, c.close || 0].filter(Boolean);
    return {
      id, aid: a.id, title: e.title, watch: !!c.watch,
      left: ends.length ? Math.max(0, Math.round((Math.min(...ends) - now) / 1000)) : null,
      qs: a.order.map(i => e.qs.find(q => q.id === i)).filter(Boolean).map(q => ({ id: q.id, type: q.type, text: q.text, options: (a.opts?.[q.id] || q.options.map((_, i) => i)).map(i => [i, q.options[i]]) }))
    };
  },
  submit({ id, answers = {}, away }, me) {
    const e = db.exams.find(e => e.id === id), a = db.attempts.find(a => a.exam === id && a.student === me.id);
    need(e && a, 'Chưa bắt đầu làm bài');
    if (!a.done) {
      Object.assign(a, { done: Date.now(), answers, away: +away || 0, score: grade(e, a.order, answers),
        late: e.minutes > 0 && Date.now() - a.start > (e.minutes * 60 + 60) * 1000 });
      save();
    }
    return result(e, a);
  },
  review({ id }, me) {
    const e = db.exams.find(e => e.id === id), a = db.attempts.find(a => a.exam === id && a.student === me.id && a.done);
    need(e && a, 'Chưa có bài làm'); return result(e, a);
  },
  liveJoin({ pin }, me) {
    const r = rooms[pin]; need(r, 'Mã phòng không đúng');
    r.players[me.id] ||= { name: me.name, score: 0, last: -1 };
    return liveView(r, me.id);
  },
  liveState({ pin }, me) { need(rooms[pin], 'Phòng đã đóng'); return liveView(rooms[pin], me.id); },
  liveAns({ pin, i, choice }, me) {
    const r = rooms[pin], p = r?.players[me.id]; need(p, 'Bạn chưa vào phòng');
    const left = r.sec - (Date.now() - r.t0) / 1000;
    if (i === r.i && r.qs[i] && p.last !== i && left > 0) {
      p.last = i;
      if (choice === r.qs[i].answer) p.score += 500 + Math.round(500 * left / r.sec);
    }
    return liveView(r, me.id);
  }
};

const plain = x => nm(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');
const lastWord = x => plain(nm(x).split(' ').pop());
const bare = x => String(x || '').replace(/[^0-9a-z]/gi, '').replace(/^0+(?=.)/, '').toLowerCase();
// Ảnh bìa khi chia sẻ link, gộp sẵn trong file này
const OG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAABLAAAAJ2CAIAAADAIuwLAAAWfmNhQlgAABZ+anVtYgAAAB5qdW1kYzJwYQARABCAAACqADibcQNjMnBhAAAAFlhqdW1iAAAAR2p1bWRjMm1hABEAEIAAAKoAOJtxA3VybjpjMnBhOmE5MTM4ZTE0LWRiYWQtNDBjZC04NTQ0LWY1NGVkMmQ2MTMxYwAAAAOTanVtYgAAAClqdW1kYzJhcwARABCAAACqADibcQNjMnBhLmFzc2VydGlvbnMAAAAAuGp1bWIAAABEanVtZGNib3IAEQAQgAAAqgA4m3ETYzJwYS5pbmdyZWRpZW50LnYzAAAAABhjMnNoPgG6lCIxrngHvLlN+jlExAAAAGxjYm9yo2lkYzpmb3JtYXRpaW1hZ2UvcG5namluc3RhbmNlSUR4LHhtcDppaWQ6MjU5NWM3ZjUtODE5OS00YTRiLThiMWYtOWRjMTYwNzllYjVlbHJlbGF0aW9uc2hpcGhwYXJlbnRPZgAAAeJqdW1iAAAAQWp1bWRjYm9yABEAEIAAAKoAOJtxE2MycGEuYWN0aW9ucy52MgAAAAAYYzJzaGUi8wYdwqun0NtEX6LT3UUAAAGZY2JvcqJnYWN0aW9uc4KiZmFjdGlvbmtjMnBhLm9wZW5lZGpwYXJhbWV0ZXJzoWtpbmdyZWRpZW50c4GiY3VybHgtc2VsZiNqdW1iZj1jMnBhLmFzc2VydGlvbnMvYzJwYS5pbmdyZWRpZW50LnYzZGhhc2hYIOKlXTxf3QXeq5wIzxqPIXuJY0kTXvxvQQ1O0/C6yQxnpGZhY3Rpb254HWNvbS5hbnRocm9waWMuY2xhdWRlLnByb3ZpZGVkanBhcmFtZXRlcnOheB9jb20uYW50aHJvcGljLm9yaWdpbi1jb25maWRlbmNlZ3Vua25vd25rZGVzY3JpcHRpb254ZkNsYXVkZSBwcm92aWRlZCB0aGlzIGZpbGUgYXQgdGhlIHJlcXVlc3Qgb2YgYSB1c2VyIGFuZCBtYXkgaGF2ZSBjcmVhdGVkIG9yIG1vZGlmaWVkIHRoZSBmaWxlIGNvbnRlbnRzLm1zb2Z0d2FyZUFnZW50oWRuYW1lZkNsYXVkZXJhbGxBY3Rpb25zSW5jbHVkZWT1AAAAyGp1bWIAAABAanVtZGNib3IAEQAQgAAAqgA4m3ETYzJwYS5oYXNoLmRhdGEAAAAAGGMyc2jHDh0fK/ZoDSUQjarYl5ifAAAAgGNib3KlY2FsZ2ZzaGEyNTZjcGFkTQAAAAAAAAAAAAAAAABkaGFzaFggAKM4Okg/FIZPmc9gB9XAHnrSuinr05/qPlXNKF7qhbFkbmFtZW5qdW1iZiBtYW5pZmVzdGpleGNsdXNpb25zgaJlc3RhcnQYIWZsZW5ndGgZFooAAAI+anVtYgAAACdqdW1kYzJjbAARABCAAACqADibcQNjMnBhLmNsYWltLnYyAAAAAg9jYm9ypWNhbGdmc2hhMjU2aXNpZ25hdHVyZXhNc2VsZiNqdW1iZj0vYzJwYS91cm46YzJwYTphOTEzOGUxNC1kYmFkLTQwY2QtODU0NC1mNTRlZDJkNjEzMWMvYzJwYS5zaWduYXR1cmVqaW5zdGFuY2VJRHgseG1wOmlpZDo3MTgxMjAzYi01MGEwLTQ1YWUtOGE4Ny1iMDgyYTM0Yjg2ZTFyY3JlYXRlZF9hc3NlcnRpb25zg6JjdXJseC1zZWxmI2p1bWJmPWMycGEuYXNzZXJ0aW9ucy9jMnBhLmluZ3JlZGllbnQudjNkaGFzaFgg4qVdPF/dBd6rnAjPGo8he4ljSRNe/G9BDU7T8LrJDGeiY3VybHgqc2VsZiNqdW1iZj1jMnBhLmFzc2VydGlvbnMvYzJwYS5hY3Rpb25zLnYyZGhhc2hYIJqt+uCWJ8j5Ut55EPb02qJZZRh51C3XvkVyQNb8xu8PomN1cmx4KXNlbGYjanVtYmY9YzJwYS5hc3NlcnRpb25zL2MycGEuaGFzaC5kYXRhZGhhc2hYIMUd6EZXqjCxggdBQzV0ToN3NrA8ZafdjCp9/YYsujNmdGNsYWltX2dlbmVyYXRvcl9pbmZvo2RuYW1lb0FudGhyb3BpYyBGaWxlc2d2ZXJzaW9uZTEuMC4wa3NwZWNWZXJzaW9uZTIuNC4wAAAQOGp1bWIAAAAoanVtZGMyY3MAEQAQgAAAqgA4m3EDYzJwYS5zaWduYXR1cmUAAAAQCGNib3LShFkCEqIBJhghWQIKMIICBjCCAY2gAwIBAgIUQOWgCu7COdC+uIP6BkIFPWdVEwAwCgYIKoZIzj0EAwMwSTEXMBUGA1UEChMOQW50aHJvcGljLCBQQkMxLjAsBgNVBAMTJUFudGhyb3BpYyBDb250ZW50IENyZWRlbnRpYWxzIFJvb3QgQ0EwHhcNMjYwODA3MTg0MzU2WhcNMjgwODA2MTk0MzU2WjBEMRcwFQYDVQQKEw5BbnRocm9waWMsIFBCQzEpMCcGA1UEAxMgQW50aHJvcGljIENsYXVkZSBDb250ZW50IFNpZ25pbmcwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAASYegpry1AYBRTVNL1CpTlbROnY3dey+UrsF9C3phYrATN3ZHf93Mo8RQN0KOUuOn19P4oWNFWe5n2/She9N7eTo1gwVjAOBgNVHQ8BAf8EBAMCB4AwFQYDVR0lBA4wDAYKKwYBBAGD6F4CATAMBgNVHRMBAf8EAjAAMB8GA1UdIwQYMBaAFM5R4gSBTmRbI/jjxM+aPpzB11zCMAoGCCqGSM49BAMDA2cAMGQCMDFzHRSeAXrSy1WOzkbhPZ6Km2wGTmZ/2gK18k8BQGXyqz88Rdrz6CTX9flAnYNVxgIwcF9c3fVhqmJKpi+UhasNUMko69cyX6STPfta3Q8EjyzDjzoyrol46FP6VFHhvUcJoWNwYWRZDZ4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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', 'base64');
function handle(b, ip) {
  if (b.a === 'login') {
    guard('gv' + ip, b.pass === PASS, 'Sai mật khẩu');
    const token = uid(); db.sessions[token] = { role: 'teacher' }; save(); return { token, role: 'teacher' };
  }
  if (b.a === 'join') {
    const name = nm(b.name), sbd = nm(b.sbd);
    const fail = msg => { (db.fails ||= []).unshift({ at: Date.now(), code: String(b.code).slice(0, 12), name, sbd, msg }); db.fails.length = Math.min(db.fails.length, 50); save(); need(false, msg); };
    const c = db.classes.find(c => c.code === String(b.code).replace(/\D/g, '')); if (!c) fail('Mã lớp không đúng. Mã lớp gồm 6 chữ số');
    if (!name || !bare(sbd)) fail('Nhập họ tên và số báo danh');
    const key = 'hs' + c.id + plain(name);
    guard(key, true);
    // Số báo danh là chính: bỏ qua khoảng trắng, số 0 ở đầu. Họ tên bỏ qua dấu và chữ hoa
    const same = x => plain(x.name) === plain(name), num = x => bare(x.sbd) === bare(sbd);
    const mine = db.students.filter(x => x.classId === c.id), bySbd = mine.filter(num), byName = mine.filter(same);
    let s = bySbd.find(same) || (bySbd.length === 1 && lastWord(bySbd[0].name) === lastWord(name) ? bySbd[0] : null) || byName.find(x => !x.sbd);
    if (!s) {
      const other = db.students.filter(x => same(x) && num(x));
      if (other.length === 1) s = other[0]; // gõ nhầm mã lớp: vào đúng lớp của mình
      else if (bySbd.length || byName.length) {
        try { guard(key, false, bySbd.length ? 'Họ tên không khớp với số báo danh này' : 'Số báo danh không đúng với họ tên này'); } catch (e) { fail(e.message); }
      } else { s = { id: uid(), classId: c.id, name, sbd, at: Date.now() }; db.students.push(s); }
    }
    if (!s.sbd) s.sbd = sbd;
    const token = uid(); db.sessions[token] = { role: 'student', id: s.id }; save(); return { token, role: 'student' };
  }
  const ses = db.sessions[b.token];
  const me = ses?.role === 'student' && db.students.find(s => s.id === ses.id);
  need(ses && (ses.role === 'teacher' || me), 'Hãy đăng nhập lại');
  const set = me ? student : teacher;
  need(Object.hasOwn(set, b.a), 'Không có quyền');
  return set[b.a](b, me) || {};
}

load().then(() => http.createServer((req, res) => {
  if (req.method !== 'POST') {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/og.png') { res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': OG.length }); return res.end(OG); }
    // Thẻ xem trước khi dán link vào Zalo, Messenger
    const e = db.exams.find(e => e.id === u.searchParams.get('de'));
    const text = x => String(x).replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
    const host = 'https://' + String(req.headers.host).replace(/[^\w.:-]/g, '');
    const title = text(e ? e.title : 'ExamPro: luyện thi Lịch sử');
    const meta = `<meta property="og:type" content="website"><meta property="og:title" content="${title}"><meta property="og:description" content="${e ? 'Làm bài trên ExamPro' : 'Vào lớp, làm đề và xem điểm trên ExamPro'}"><meta property="og:image" content="${host}/og.png?v=3"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:url" content="${host}${text(u.search ? '/' + u.search : '/')}">`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').replace('</head>', () => meta + '</head>'));
  }
  const chunks = []; let size = 0;
  req.on('data', d => { size += d.length; if (size > 1e6) req.destroy(); else chunks.push(d); });
  req.on('end', () => {
    let code = 200, out;
    try { out = handle(JSON.parse(Buffer.concat(chunks)), req.socket.remoteAddress); }
    catch (e) { code = 400; out = { error: e.message }; }
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(out));
  });
}).listen(PORT, () => console.log(`Mở http://localhost:${PORT}\nMật khẩu giáo viên: ${PASS}`)))
  .catch(e => { console.error(e.message); process.exit(1); });
