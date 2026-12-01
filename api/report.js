// 오답 신고 저장 API (Vercel 함수 + Supabase). api/collect.js의 인프라를 그대로 재사용한다.
//
// POST /api/report            { cat, question, answer, client }
//   유저가 검색 결과에서 틀린 답을 보고 🚩 신고. 신고 1건 = submissions 표의 1줄 (pathname 'report/…').
//   같은 (cat, 질문)이 이미 pending이면 새로 넣지 않는다(중복 신고 방지).
// GET  /api/report?key=<관리자>&cursor=...
//   status=pending 인 신고 목록(id·pathname·cat·question·answer…)을 돌려준다. 나중에 qplayquiz로 정정할 때 쓴다.
// POST /api/report?key=<관리자>  { resolve: [{ pathname, corrected_answer }] }
//   해당 신고 record의 status를 'resolved'로 바꾸고 corrected_answer를 기록한다(정정 스크립트가 호출).
//
// 저장소: collect.js와 '같은' submissions 표를 그대로 쓴다(스키마 변경 불필요).
//   pathname이 'report/…' 라서 수집('submissions/…')·AI('ai/…')와 섞이지 않고,
//   족보 병합 루틴(merge_collected.py)은 'submissions/' 만 읽으므로 report는 자동으로 제외된다.
// record(jsonb) = { kind:'report', cat, question, answer, status:'pending', client, qhash, ua?, at }
//
// 필요 설정(Vercel 환경변수): SUPABASE_URL, SUPABASE_SECRET_KEY — collect.js와 동일한 것을 그대로 쓴다.
// 관리자 키·Origin 게이트·Supabase 접근은 collect.js에서 그대로 가져와(import) 재사용한다.
import crypto from 'node:crypto';
import { supabase, isAdminKey, setCors } from './collect.js';

// collect.js의 SHEETS와 같은 집합(참고용). 신고는 다른 카테고리도 올 수 있어 cat으로는 막지 않는다.
export const KNOWN_CATS = new Set(['가로세로', '꽁꽁', '올라올라(꼬로록)', 'ox,xo']);

const REPORT_ITEM_RE = /^report\/\d{4}-\d{2}-\d{2}\/\d{13}-[0-9a-f]{24}\.json$/;
const PAGE = 1000;

function clean(value, max) {
    if (typeof value !== 'string') return '';
    return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// collect.js의 compact와 같은 규칙 (공백·기호를 지운 '같은 문제' 비교용)
const compact = s => String(s || '').replace(/[^0-9A-Za-z가-힣]/g, '');

// 같은 문제를 가리키는 짧은 해시 (cat + 질문 compact). pending 중복 신고를 거를 때 쓴다.
export function qhashOf(cat, question) {
    return crypto.createHash('sha256').update(`${compact(cat)}|${compact(question)}`).digest('hex').slice(0, 16);
}

// 신고 1건을 깨끗한 record로 만든다 (순수 함수 — node 단위 확인용). 못 쓰면 null.
export function buildReportRecord(body, ua) {
    const cat = clean(body?.cat, 40);
    const question = clean(body?.question, 300);
    const answer = clean(body?.answer, 120);
    const client = clean(body?.client, 40);
    // 질문에 글자가 거의 없으면(잘못 눌림 등) 버린다. 그 외엔 과하게 막지 않는다.
    if ((question.match(/[가-힣A-Za-z0-9]/g) || []).length < 2 || !answer) return null;
    const rec = { kind: 'report', cat, question, answer, status: 'pending', client, qhash: qhashOf(cat, question), at: new Date().toISOString() };
    const u = clean(ua, 200);
    if (u) rec.ua = u;
    return rec;
}

// 'report/YYYY-MM-DD/<13자리ms>-<24hex>.json' — collect.js의 submissions 경로와 같은 모양(앞머리만 report)
export function reportPathname(at) {
    return `report/${String(at).slice(0, 10)}/${Date.now()}-${crypto.randomBytes(12).toString('hex')}.json`;
}

async function readBody(req, limit = 64 * 1024) {
    if (req.body && typeof req.body === 'object') return req.body;
    if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > limit) throw new Error('too large');
        chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

async function handle(req, res, db) {
    // 관리자(?key=...): pending 목록 조회(GET) / 정정 반영(POST { resolve })
    if (req.query?.key !== undefined) {
        if (!isAdminKey(req.query.key)) return res.status(401).json({ ok: false, error: 'unauthorized' });

        if (req.method === 'GET') {
            const after = /^\d{1,15}$/.test(String(req.query?.cursor || '')) ? String(req.query.cursor) : '0';
            const rows = await db(`submissions?select=id,pathname,record&pathname=like.report%2F*&record->>status=eq.pending&id=gt.${after}&order=id.asc&limit=${PAGE}`) || [];
            const hasMore = rows.length === PAGE;
            return res.status(200).json({
                ok: true,
                items: rows.map(r => ({
                    id: r.id,
                    pathname: r.pathname,
                    cat: r.record?.cat,
                    question: r.record?.question,
                    answer: r.record?.answer,
                    client: r.record?.client,
                    at: r.record?.at
                })),
                cursor: hasMore ? String(rows[rows.length - 1].id) : null,
                hasMore
            });
        }

        if (req.method === 'POST') {
            let body;
            try { body = await readBody(req); } catch (e) { return res.status(400).json({ ok: false, error: 'bad-body' }); }
            const list = Array.isArray(body?.resolve) ? body.resolve.slice(0, 200) : null;
            if (!list || !list.length) return res.status(400).json({ ok: false, error: 'no-resolve' });
            let resolved = 0;
            for (const r of list) {
                const pathname = clean(r?.pathname, 120);
                if (!REPORT_ITEM_RE.test(pathname)) continue;
                const rows = await db(`submissions?select=record&pathname=eq.${encodeURIComponent(pathname)}&limit=1`);
                if (!rows || !rows.length) continue;
                // 기존 record를 통째로 읽어 status/corrected_answer만 바꿔 다시 쓴다 (jsonb 부분 병합 대신 안전하게)
                const record = { ...rows[0].record, status: 'resolved', corrected_answer: clean(r?.corrected_answer, 120), resolved_at: new Date().toISOString() };
                await db(`submissions?pathname=eq.${encodeURIComponent(pathname)}`, {
                    method: 'PATCH',
                    headers: { Prefer: 'return=minimal' },
                    body: JSON.stringify({ record })
                });
                resolved++;
            }
            return res.status(200).json({ ok: true, resolved });
        }

        return res.status(405).json({ ok: false, error: 'method-not-allowed' });
    }

    // 누구나: 신고 1건 접수
    if (req.method === 'POST') {
        let body;
        try { body = await readBody(req); } catch (e) { return res.status(400).json({ ok: false, error: 'bad-body' }); }
        const record = buildReportRecord(body, req.headers['user-agent']);
        if (!record) return res.status(400).json({ ok: false, error: 'no-valid-report' });

        // 같은 (cat,질문)이 이미 pending이면 새로 넣지 않는다 (중복 신고 방지). 조회 실패해도 접수는 계속한다.
        try {
            const dup = await db(`submissions?select=id&pathname=like.report%2F*&record->>qhash=eq.${record.qhash}&record->>status=eq.pending&limit=1`);
            if (dup && dup.length) return res.status(200).json({ ok: true, duplicate: true });
        } catch (e) { /* 중복 조회 실패는 무시 */ }

        const pathname = reportPathname(record.at);
        await db('submissions', {
            method: 'POST',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ pathname, uploaded_at: record.at, record })
        });
        return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ ok: false, error: 'method-not-allowed' });
}

export default async function handler(req, res) {
    setCors(req, res);
    if (req.method === 'OPTIONS') return res.status(204).end();
    const db = supabase();
    if (!db) return res.status(503).json({ ok: false, error: 'storage-not-configured' });
    try {
        return await handle(req, res, db);
    } catch (e) {
        // 원인(cause)까지 남긴다 (collect.js와 동일): 주소 오타면 'fetch failed'만으로는 알 수 없다
        console.error('report failed:', e && e.message, e && e.cause ? `(${e.cause.code || ''} ${e.cause.message || ''})` : '');
        return res.status(502).json({ ok: false, error: 'storage-failed' });
    }
}
