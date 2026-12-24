/**
 * ExamFlow Digital Answer-Sheet Evaluation & Non-Destructive Canvas Annotation Engine
 */
let wsData = null;
let currentPageIdx = 0;
let zoom = 1.0;
let rotation = 0;
let activeTool = 'pen-red';
let isDrawing = false;
let currentObj = null;

// Per-image annotation object arrays & redo stacks (keyed by answer_image_id)
const pageObjects = new Map();
const pageRedoStacks = new Map();
const sheetUrlCache = new Map();

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initProtectedPage(['teacher', 'super_admin'], 'Digital Evaluation Workspace');
  if (!user) return;

  const subId = new URLSearchParams(window.location.search).get('submission_id');
  if (!subId) {
    showToast('Missing submission_id.', 'error');
    window.location.href = '/pages/teacher-submissions.html';
    return;
  }

  bindToolbarEvents();
  bindCanvasPointerEvents();
  await loadWorkspace(subId);
});


let mcqReviewCache = null;
let activeMcqFilter = 'all';

function buildDonutSvg(correct, wrong, skipped) {
  const total = Math.max(1, correct + wrong + skipped);
  const r = 68;
  const c = 2 * Math.PI * r;
  const cLen = (correct / total) * c;
  const wLen = (wrong / total) * c;
  const sLen = (skipped / total) * c;
  const attempted = correct + wrong;
  const accuracy = attempted > 0 ? Math.round((correct / attempted) * 100) : 0;

  return `
    <svg viewBox="0 0 180 180" width="180" height="180" style="display:block;flex-shrink:0;" aria-label="MCQ Performance Breakdown Chart">
      <circle cx="90" cy="90" r="${r}" fill="none" stroke="rgba(148,163,184,0.2)" stroke-width="22"/>
      ${correct > 0 ? `<circle cx="90" cy="90" r="${r}" fill="none" stroke="#10b981" stroke-width="22" stroke-dasharray="${cLen} ${c}" stroke-dashoffset="0" transform="rotate(-90 90 90)"/>` : ''}
      ${wrong > 0 ? `<circle cx="90" cy="90" r="${r}" fill="none" stroke="#ef4444" stroke-width="22" stroke-dasharray="${wLen} ${c}" stroke-dashoffset="${-cLen}" transform="rotate(-90 90 90)"/>` : ''}
      ${skipped > 0 ? `<circle cx="90" cy="90" r="${r}" fill="none" stroke="#64748b" stroke-width="22" stroke-dasharray="${sLen} ${c}" stroke-dashoffset="${-(cLen + wLen)}" transform="rotate(-90 90 90)"/>` : ''}
      <text x="90" y="85" text-anchor="middle" fill="currentColor" font-size="26" font-weight="800">${accuracy}%</text>
      <text x="90" y="106" text-anchor="middle" fill="#94a3b8" font-size="11" font-weight="600" letter-spacing="0.06em">ACCURACY</text>
    </svg>`;
}

function getOptionText(item, letter) {
  if (!letter) return '';
  const map = { A: item.option_a, B: item.option_b, C: item.option_c, D: item.option_d };
  return map[String(letter).toUpperCase()] || '';
}

function renderMcqFilterList() {
  const listWrap = document.getElementById('mcq-review-list');
  if (!listWrap || !mcqReviewCache) return;
  const items = (mcqReviewCache.review || []).filter((it) => {
    if (activeMcqFilter === 'correct') return it.is_correct;
    if (activeMcqFilter === 'wrong') return !!it.selected_option && !it.is_correct;
    if (activeMcqFilter === 'skipped') return !it.selected_option;
    return true;
  });

  if (!items.length) {
    listWrap.innerHTML = '<div class="empty-state" style="padding:24px;">No questions match this filter.</div>';
    return;
  }

  listWrap.innerHTML = items.map((it) => {
    const isSkipped = !it.selected_option;
    const statusLabel = isSkipped ? 'Skipped' : (it.is_correct ? 'Correct' : 'Wrong');
    const accent = isSkipped ? '#64748b' : (it.is_correct ? '#10b981' : '#ef4444');
    const badgeCls = isSkipped ? 'badge-neutral' : (it.is_correct ? 'badge-success' : 'badge-danger');
    const markStr = it.marks_awarded > 0 ? `+${it.marks_awarded}` : (it.marks_awarded < 0 ? `${it.marks_awarded}` : '0');
    const chosenText = it.selected_option ? `${it.selected_option}) ${getOptionText(it, it.selected_option)}` : 'Not answered';
    const correctText = `${it.correct_option}) ${getOptionText(it, it.correct_option)}`;

    return `
      <div style="padding:14px 16px;border-radius:10px;border:1px solid var(--border);border-left:4px solid ${accent};background:var(--surface-alt);margin-bottom:10px;">
        <div class="flex justify-between items-center mb-2" style="flex-wrap:wrap;gap:8px;">
          <div class="flex items-center gap-2">
            <strong style="font-size:0.9rem;">Q${it.question_number}</strong>
            <span class="badge ${badgeCls}">${statusLabel}</span>
          </div>
          <span style="font-weight:700;font-size:0.88rem;color:${accent};">${markStr} / ${it.marks}</span>
        </div>
        <div class="mcq-math" style="font-size:0.95rem;margin-bottom:10px;line-height:1.5;">${escapeHtml(it.question_text)}</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;font-size:0.86rem;">
          <div style="padding:8px 10px;border-radius:7px;background:var(--surface);border:1px solid var(--border);">
            <div class="text-muted" style="font-size:0.74rem;margin-bottom:2px;">STUDENT ANSWER</div>
            <div class="mcq-math" style="font-weight:600;color:${accent};">${escapeHtml(chosenText)}</div>
          </div>
          <div style="padding:8px 10px;border-radius:7px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.3);">
            <div class="text-muted" style="font-size:0.74rem;margin-bottom:2px;">CORRECT ANSWER</div>
            <div class="mcq-math" style="font-weight:600;color:#6ee7b7;">${escapeHtml(correctText)}</div>
          </div>
        </div>
        ${it.explanation ? `<div class="text-sm text-muted mcq-math" style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);"><strong>Explanation:</strong> ${escapeHtml(it.explanation)}</div>` : ''}
      </div>`;
  }).join('');

  listWrap.querySelectorAll('.mcq-math').forEach((el) => renderMathSafe(el));
}

async function renderMcqEvaluationView(subId) {
  document.getElementById('written-eval-layout').style.display = 'none';
  document.getElementById('question-review-section').style.display = 'none';
  document.getElementById('save-ann-btn').style.display = 'none';
  document.getElementById('save-draft-btn').style.display = 'none';
  const pubBtn = document.getElementById('publish-result-btn');
  pubBtn.style.display = 'inline-flex';
  pubBtn.textContent = wsData.is_published ? '✅ Published (Re-publish)' : 'Publish Result';
  document.getElementById('print-report-btn').style.display = 'inline-flex';

  const host = document.getElementById('mcq-analytics-view');
  host.style.display = 'block';
  host.innerHTML = '<div class="card"><div class="spinner"></div></div>';

  try {
    const data = await api.get(`/submissions/${subId}/mcq/review`);
    mcqReviewCache = data;
    activeMcqFilter = 'all';

    const total = data.total_questions || 0;
    const correct = data.correct_count || 0;
    const wrong = data.wrong_count || 0;
    const skipped = data.unanswered_count || 0;
    const pct = (n) => total > 0 ? Math.round((n / total) * 1000) / 10 : 0;
    const negTotal = (data.review || [])
      .filter((it) => it.marks_awarded < 0)
      .reduce((acc, it) => acc + Math.abs(it.marks_awarded), 0);

    const pendingBannerHtml = !wsData.is_published
      ? `<div class="card mb-4" style="border-left:4px solid #f59e0b;padding:14px 18px;background:rgba(245,158,11,0.08);">
           <div class="flex justify-between items-center" style="flex-wrap:wrap;gap:10px;">
             <div>
               <strong style="color:#fbbf24;">⏳ Result Pending Publication</strong>
               <div class="text-sm text-muted" style="margin-top:2px;">Only visible to you. The student sees "Result Pending" until you click <strong>Publish Result</strong> above.</div>
             </div>
           </div>
         </div>`
      : '';

    host.innerHTML = `
      ${pendingBannerHtml}
      <!-- Clean Screenshot-Ready Summary Card -->
      <div class="card mb-4" style="padding:22px;">
        <div class="flex justify-between items-center mb-4" style="flex-wrap:wrap;gap:12px;border-bottom:1px solid var(--border);padding-bottom:14px;">
          <div>
            <span class="badge badge-primary" style="margin-bottom:6px;">MCQ Performance Report</span>
            <h2 style="margin:2px 0 4px;font-size:1.35rem;">${escapeHtml(data.exam_title)}</h2>
            <div class="text-sm text-muted">Student: <strong>${escapeHtml(wsData.student_name)}</strong>${wsData.student_id_number ? ` (${escapeHtml(wsData.student_id_number)})` : ''} • ${escapeHtml(wsData.exam_subject)}</div>
          </div>
          <div style="text-align:right;">
            <div style="font-size:2rem;font-weight:800;line-height:1.1;">${data.total_obtained_marks} <span style="font-size:1.1rem;font-weight:500;color:var(--text-muted);">/ ${data.total_max_marks}</span></div>
            <div class="text-sm" style="margin-top:4px;"><strong>${data.percentage}%</strong> • Grade <span class="badge badge-success">${escapeHtml(data.grade)}</span></div>
          </div>
        </div>

        <div style="display:flex;gap:28px;align-items:center;flex-wrap:wrap;">
          <div style="display:flex;flex-direction:column;align-items:center;gap:10px;margin:0 auto;">
            ${buildDonutSvg(correct, wrong, skipped)}
            <div class="flex gap-3 text-sm" style="flex-wrap:wrap;justify-content:center;">
              <span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:10px;height:10px;border-radius:50%;background:#10b981;display:inline-block;"></span>Correct ${pct(correct)}%</span>
              <span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:10px;height:10px;border-radius:50%;background:#ef4444;display:inline-block;"></span>Wrong ${pct(wrong)}%</span>
              <span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:10px;height:10px;border-radius:50%;background:#64748b;display:inline-block;"></span>Skipped ${pct(skipped)}%</span>
            </div>
          </div>

          <div style="flex:1;min-width:260px;">
            <div class="mcq-kpi-grid mb-3">
              <div class="mcq-kpi-tile" style="border-top:3px solid #10b981;">
                <div class="mcq-kpi-label">Correct</div>
                <div class="mcq-kpi-value" style="color:#10b981;">${correct}</div>
                <div class="mcq-kpi-sub">${pct(correct)}% of ${total}</div>
              </div>
              <div class="mcq-kpi-tile" style="border-top:3px solid #ef4444;">
                <div class="mcq-kpi-label">Wrong</div>
                <div class="mcq-kpi-value" style="color:#ef4444;">${wrong}</div>
                <div class="mcq-kpi-sub">${pct(wrong)}%${negTotal > 0 ? ` • −${Math.round(negTotal * 100) / 100} neg` : ''}</div>
              </div>
              <div class="mcq-kpi-tile" style="border-top:3px solid #64748b;">
                <div class="mcq-kpi-label">Skipped</div>
                <div class="mcq-kpi-value" style="color:#94a3b8;">${skipped}</div>
                <div class="mcq-kpi-sub">${pct(skipped)}% unanswered</div>
              </div>
              <div class="mcq-kpi-tile" style="border-top:3px solid var(--primary);">
                <div class="mcq-kpi-label">Attempted</div>
                <div class="mcq-kpi-value">${correct + wrong}</div>
                <div class="mcq-kpi-sub">${pct(correct + wrong)}% attempted</div>
              </div>
            </div>
            <div style="height:10px;border-radius:999px;overflow:hidden;display:flex;background:rgba(148,163,184,0.2);">
              <div style="width:${pct(correct)}%;background:#10b981;" title="Correct"></div>
              <div style="width:${pct(wrong)}%;background:#ef4444;" title="Wrong"></div>
              <div style="width:${pct(skipped)}%;background:#64748b;" title="Skipped"></div>
            </div>
          </div>
        </div>
      </div>

      <!-- Clean Question Breakdown -->
      <div class="card">
        <div class="flex justify-between items-center mb-3" style="flex-wrap:wrap;gap:10px;">
          <h3 class="card-title" style="margin:0;">Answer Breakdown</h3>
          <div class="flex gap-2" id="mcq-filter-bar" style="flex-wrap:wrap;">
            <button type="button" class="mcq-filter-btn active" data-filter="all">All (${total})</button>
            <button type="button" class="mcq-filter-btn" data-filter="correct">Correct (${correct})</button>
            <button type="button" class="mcq-filter-btn" data-filter="wrong">Wrong (${wrong})</button>
            <button type="button" class="mcq-filter-btn" data-filter="skipped">Skipped (${skipped})</button>
          </div>
        </div>
        <div id="mcq-review-list"></div>
      </div>
    `;

    host.querySelectorAll('.mcq-filter-btn').forEach((btn) => {
      btn.onclick = () => {
        host.querySelectorAll('.mcq-filter-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        activeMcqFilter = btn.dataset.filter;
        renderMcqFilterList();
      };
    });

    renderMcqFilterList();
  } catch (err) {
    host.innerHTML = `<div class="card"><div class="empty-state">${escapeHtml(err.message)}</div></div>`;
  }
}

async function loadWorkspace(subId) {
  try {
    wsData = await api.get(`/submissions/${subId}/evaluation`);
    document.getElementById('eval-exam-title').textContent = wsData.exam_title;
    document.getElementById('eval-student-meta').textContent =
      ` • ${wsData.student_name} (${wsData.student_id_number || 'Student'})`;
    document.getElementById('eval-status-badge').innerHTML = statusBadge(wsData.status);

    if (wsData.exam_type === 'mcq') {
      await renderMcqEvaluationView(subId);
      return;
    }

    // Load saved annotations into map
    pageObjects.clear();
    pageRedoStacks.clear();
    for (const img of wsData.images) {
      const saved = wsData.annotations.find((a) => a.answer_image_id === img.id);
      pageObjects.set(img.id, saved && saved.canvas_data && saved.canvas_data.objects
        ? JSON.parse(JSON.stringify(saved.canvas_data.objects))
        : []);
      pageRedoStacks.set(img.id, []);
    }

    // Populate feedback fields
    document.getElementById('fb-overall').value = wsData.overall_comments || '';
    document.getElementById('fb-strengths').value = wsData.strengths || '';
    document.getElementById('fb-improve').value = wsData.areas_for_improvement || '';
    document.getElementById('fb-suggestions').value = wsData.suggestions || '';
    document.getElementById('fb-private').value = wsData.private_notes || '';
    document.getElementById('show-annotated-toggle').checked = wsData.show_annotated_sheets !== false;

    renderQuestionMarks();
    recalcScoreUI();
    currentPageIdx = 0;
    if (wsData.images.length > 0) await loadCurrentPage();
    await renderQuestionReviewDeck();
  } catch (err) {
    showToast(err.message, 'error');
  }
}


function renderMathSafe(el, attempt = 0) {
  if (!el) return;
  if (window.renderMathInElement) {
    try {
      renderMathInElement(el, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false },
          { left: '\\[', right: '\\]', display: true },
        ],
        ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
        throwOnError: false,
      });
    } catch {}
  } else if (attempt < 20) {
    setTimeout(() => renderMathSafe(el, attempt + 1), 150);
  }
}

function parseRubricLines(rubricText) {
  if (!rubricText) return [];
  const bnToEn = (s) => s.replace(/[০-৯]/g, (d) => '০১২৩৪৫৬৭৮৯'.indexOf(d));
  return String(rubricText)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/[:\-—=]\s*(\d+(?:\.\d+|[০-৯]+)?)\s*(?:marks?|নম্বর|pts?)?\s*$/i);
      const pts = m ? parseFloat(bnToEn(m[1])) : null;
      return { text: line, pts: Number.isFinite(pts) ? pts : null };
    });
}

async function renderQuestionReviewDeck() {
  const deck = document.getElementById('question-review-deck');
  if (!deck || !wsData) return;
  const sortedQs = [...(wsData.questions || [])].sort((a, b) => a.question_number - b.question_number);
  if (!sortedQs.length) {
    deck.innerHTML = '<div class="empty-state">No questions configured for this examination.</div>';
    return;
  }

  const evalMap = new Map((wsData.question_evaluations || []).map((qe) => [qe.exam_question_id, qe]));
  deck.innerHTML = '';

  for (const q of sortedQs) {
    const qImgs = (wsData.images || []).filter((i) => i.exam_question_id === q.id);
    const rubricSteps = parseRubricLines(q.marking_rubric);
    const existing = evalMap.get(q.id);
    const curMark = existing ? existing.awarded_marks : '';

    const card = document.createElement('div');
    card.className = 'mb-4';
    card.style.cssText = 'padding:16px;border:1px solid var(--border);border-radius:10px;background:var(--surface-alt);';

    const imgsHtml = qImgs.length
      ? qImgs.map((img) => {
          const globalIdx = wsData.images.findIndex((x) => x.id === img.id);
          return `<div style="display:inline-flex;flex-direction:column;gap:6px;max-width:340px;">
            <img class="deck-sheet-thumb" data-img-id="${img.id}" data-idx="${globalIdx}" alt="Page ${img.page_number}" style="max-width:320px;width:100%;max-height:360px;object-fit:contain;border-radius:8px;border:1px solid var(--border);background:#fff;cursor:pointer;" title="Click to open on annotation canvas"/>
            <button type="button" class="btn btn-outline btn-sm deck-jump-btn" data-idx="${globalIdx}">✏️ Annotate Page ${img.page_number}</button>
          </div>`;
        }).join('')
      : '<div class="text-sm text-muted" style="font-style:italic;">No handwritten answer image linked specifically to this question.</div>';

    const ansHtml = q.model_answer
      ? `<div class="deck-math" style="white-space:pre-wrap;font-size:0.93rem;line-height:1.55;">${escapeHtml(q.model_answer)}</div>`
      : '<div class="text-sm text-muted" style="font-style:italic;">No model answer added yet. (Add it in Manage Exams → Paper &amp; Qs)</div>';

    const rubricHtml = rubricSteps.length
      ? `<div style="display:flex;flex-direction:column;gap:6px;">
          ${rubricSteps.map((st, sIdx) => `
            <label class="flex items-center justify-between gap-2 text-sm" style="cursor:pointer;padding:6px 10px;border-radius:6px;background:var(--surface);border:1px solid var(--border);">
              <span class="flex items-center gap-2">
                ${st.pts !== null ? `<input type="checkbox" class="rubric-step-chk" data-qid="${q.id}" data-pts="${st.pts}" data-max="${q.max_marks}"/>` : '<span>•</span>'}
                <span class="deck-math">${escapeHtml(st.text)}</span>
              </span>
              ${st.pts !== null ? `<span class="badge badge-success">+${st.pts}</span>` : ''}
            </label>`).join('')}
        </div>`
      : '<div class="text-sm text-muted" style="font-style:italic;">No partial marking rubric added yet.</div>';

    card.innerHTML = `
      <div class="flex justify-between items-center mb-3" style="flex-wrap:wrap;gap:8px;border-bottom:1px solid var(--border);padding-bottom:8px;">
        <div>
          <span class="badge badge-primary" style="margin-right:8px;">Question ${q.question_number}</span>
          <strong>${escapeHtml(q.label)}</strong>
        </div>
        <div class="flex items-center gap-2">
          <span class="text-sm text-muted">Marks:</span>
          <input type="number" step="0.5" min="0" max="${q.max_marks}" value="${curMark}" class="form-control deck-mark-sync" data-qid="${q.id}" style="width:82px;padding:4px 8px;font-weight:700;"/>
          <span class="badge badge-neutral">/ ${q.max_marks}</span>
        </div>
      </div>

      <div style="margin-bottom:12px;">
        <div class="text-sm" style="font-weight:700;color:#93c5fd;margin-bottom:4px;">1. প্রশ্ন (Question)</div>
        <div class="deck-math" style="padding:10px 12px;border-radius:8px;background:var(--surface);border:1px solid var(--border);white-space:pre-wrap;font-size:0.95rem;">${escapeHtml(q.question_text || 'See attached Question Paper PDF.')}</div>
      </div>

      <div style="margin-bottom:12px;">
        <div class="text-sm" style="font-weight:700;color:#fcd34d;margin-bottom:6px;">2. স্টুডেন্টের আপলোড করা উত্তর (Student Answer)</div>
        <div class="flex gap-3" style="flex-wrap:wrap;align-items:flex-start;">${imgsHtml}</div>
      </div>

      <div style="margin-bottom:12px;">
        <div class="text-sm" style="font-weight:700;color:#6ee7b7;margin-bottom:4px;">3. সঠিক উত্তর / সলিউশন (Official Model Answer)</div>
        <div style="padding:10px 12px;border-radius:8px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.35);">${ansHtml}</div>
      </div>

      <div>
        <div class="text-sm" style="font-weight:700;color:#c4b5fd;margin-bottom:6px;">4. পার্শিয়াল মার্কিং গাইড (Partial Marking Rubric)</div>
        <div style="padding:10px 12px;border-radius:8px;background:rgba(139,92,246,0.08);border:1px solid rgba(139,92,246,0.35);">${rubricHtml}</div>
      </div>
    `;

    deck.appendChild(card);

    // Load protected thumbnail images
    for (const thumb of card.querySelectorAll('.deck-sheet-thumb')) {
      const imgId = Number(thumb.dataset.imgId);
      let url = sheetUrlCache.get(imgId);
      if (!url) {
        try {
          url = await api.fetchProtectedObjectUrl(`/submissions/${wsData.submission_id}/images/${imgId}/file`);
          sheetUrlCache.set(imgId, url);
        } catch {}
      }
      if (url) thumb.src = url;
      thumb.onclick = async () => {
        const idx = Number(thumb.dataset.idx);
        if (idx >= 0) {
          await saveCurrentPageAnnotation(true);
          currentPageIdx = idx;
          await loadCurrentPage();
          document.getElementById('viewer-container')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      };
    }

    card.querySelectorAll('.deck-jump-btn').forEach((btn) => {
      btn.onclick = async () => {
        const idx = Number(btn.dataset.idx);
        if (idx >= 0) {
          await saveCurrentPageAnnotation(true);
          currentPageIdx = idx;
          await loadCurrentPage();
          document.getElementById('viewer-container')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      };
    });

    // Two-way sync: deck mark input <-> right sidebar mark input
    const deckMarkInp = card.querySelector('.deck-mark-sync');
    deckMarkInp.addEventListener('input', () => {
      const sideInp = document.querySelector(`.question-mark-row[data-qid="${q.id}"] .q-mark-input`);
      const max = Number(q.max_marks);
      let v = parseFloat(deckMarkInp.value);
      if (Number.isFinite(v) && v > max) { v = max; deckMarkInp.value = max; }
      if (Number.isFinite(v) && v < 0) { v = 0; deckMarkInp.value = 0; }
      if (sideInp) sideInp.value = deckMarkInp.value;
      recalcScoreUI();
    });

    // Interactive partial marking step checkboxes auto-sum marks
    card.querySelectorAll('.rubric-step-chk').forEach((chk) => {
      chk.addEventListener('change', () => {
        const totalChecked = [...card.querySelectorAll('.rubric-step-chk:checked')]
          .reduce((acc, el) => acc + (parseFloat(el.dataset.pts) || 0), 0);
        const clamped = Math.min(Number(q.max_marks), Math.round(totalChecked * 100) / 100);
        deckMarkInp.value = clamped;
        const sideInp = document.querySelector(`.question-mark-row[data-qid="${q.id}"] .q-mark-input`);
        if (sideInp) sideInp.value = clamped;
        recalcScoreUI();
      });
    });

    card.querySelectorAll('.deck-math').forEach((el) => renderMathSafe(el));
  }
}

function renderQuestionMarks() {
  const container = document.getElementById('question-marks-container');
  if (!wsData.questions.length) {
    container.innerHTML = '<div class="empty-state">No questions configured for this exam.</div>';
    return;
  }
  const evalMap = new Map(wsData.question_evaluations.map((qe) => [qe.exam_question_id, qe]));
  container.innerHTML = wsData.questions.map((q) => {
    const existing = evalMap.get(q.id);
    const val = existing ? existing.awarded_marks : '';
    const comment = existing ? (existing.comment || '') : '';
    return `
      <div class="question-mark-row" data-qid="${q.id}" data-max="${q.max_marks}">
        <div class="flex justify-between items-center mb-3">
          <strong class="text-sm">${escapeHtml(q.label)}</strong>
          <span class="badge badge-neutral">Max ${q.max_marks}</span>
        </div>
        <div class="flex gap-2 items-center mb-3">
          <label class="text-sm text-muted">Awarded:</label>
          <input class="form-control q-mark-input" type="number" step="0.5" min="0" max="${q.max_marks}" value="${val}" style="width:96px;padding:6px 10px;"/>
          <span class="text-sm text-muted">/ ${q.max_marks}</span>
        </div>
        <input class="form-control q-comment-input" value="${escapeHtml(comment)}" placeholder="Question-specific comment (optional)" style="padding:7px 10px;font-size:0.84rem;"/>
      </div>`;
  }).join('');

  container.querySelectorAll('.q-mark-input').forEach((inp) => {
    inp.addEventListener('input', () => {
      const max = Number(inp.max);
      if (Number(inp.value) > max) {
        inp.value = max;
        showToast(`Cannot exceed maximum marks (${max}) for this question.`, 'warning');
      }
      if (Number(inp.value) < 0) inp.value = 0;
      const rowQid = inp.closest('.question-mark-row')?.dataset.qid;
      const deckInp = document.querySelector(`.deck-mark-sync[data-qid="${rowQid}"]`);
      if (deckInp) deckInp.value = inp.value;
      recalcScoreUI();
    });
  });
}

function computeGradeJS(pct) {
  if (pct >= 90) return 'A+';
  if (pct >= 80) return 'A';
  if (pct >= 75) return 'A-';
  if (pct >= 70) return 'B+';
  if (pct >= 65) return 'B';
  if (pct >= 60) return 'B-';
  if (pct >= 55) return 'C+';
  if (pct >= 50) return 'C';
  if (pct >= 40) return 'D';
  return 'F';
}

function recalcScoreUI() {
  let sum = 0;
  document.querySelectorAll('.q-mark-input').forEach((inp) => {
    const v = parseFloat(inp.value);
    if (!isNaN(v)) sum += v;
  });
  const max = wsData ? wsData.total_max_marks : 0;
  const pct = max > 0 ? Math.min(100, Math.round((sum / max) * 10000) / 100) : 0;
  document.getElementById('live-score-total').textContent = `${Math.round(sum * 100) / 100} / ${max}`;
  document.getElementById('live-percentage').textContent = `${pct}%`;
  document.getElementById('live-grade').textContent = `Grade: ${computeGradeJS(pct)}`;
}

async function loadCurrentPage() {
  const imgMeta = wsData.images[currentPageIdx];
  const linkedQ = wsData.questions.find((q) => q.id === imgMeta.exam_question_id);
  const qPrefix = linkedQ ? `Q${linkedQ.question_number} • ` : '';
  document.getElementById('page-indicator').textContent = `${qPrefix}Page ${imgMeta.page_number} / ${wsData.images.length}`;
  rotation = 0;

  let url = sheetUrlCache.get(imgMeta.id);
  if (!url) {
    url = await api.fetchProtectedObjectUrl(`/submissions/${wsData.submission_id}/images/${imgMeta.id}/file`);
    sheetUrlCache.set(imgMeta.id, url);
  }

  const imgEl = document.getElementById('sheet-img');
  const canvas = document.getElementById('ann-canvas');
  imgEl.onload = () => {
    const viewportW = document.getElementById('canvas-viewport').clientWidth - 48;
    const baseW = Math.min(imgEl.naturalWidth, Math.max(600, viewportW));
    const ratio = imgEl.naturalHeight / imgEl.naturalWidth;
    imgEl.style.width = `${baseW}px`;
    imgEl.style.height = `${Math.round(baseW * ratio)}px`;
    canvas.width = baseW;
    canvas.height = Math.round(baseW * ratio);
    zoom = 1.0;
    applyStageTransform();
    redrawCanvas();
  };
  imgEl.src = url;
}

function applyStageTransform() {
  const stage = document.getElementById('canvas-stage');
  stage.style.transform = `scale(${zoom}) rotate(${rotation}deg)`;
  document.getElementById('zoom-label').textContent = `${Math.round(zoom * 100)}%`;
}

function bindToolbarEvents() {
  document.querySelectorAll('#draw-tools .tool-btn').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('#draw-tools .tool-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeTool = btn.dataset.tool;
    };
  });

  document.getElementById('page-prev').onclick = async () => {
    if (currentPageIdx > 0) { await saveCurrentPageAnnotation(true); currentPageIdx--; await loadCurrentPage(); }
  };
  document.getElementById('page-next').onclick = async () => {
    if (wsData && currentPageIdx < wsData.images.length - 1) {
      await saveCurrentPageAnnotation(true); currentPageIdx++; await loadCurrentPage();
    }
  };
  document.getElementById('zoom-in').onclick = () => { zoom = Math.min(2.5, zoom + 0.15); applyStageTransform(); };
  document.getElementById('zoom-out').onclick = () => { zoom = Math.max(0.4, zoom - 0.15); applyStageTransform(); };
  document.getElementById('zoom-fit').onclick = () => { zoom = 1.0; rotation = 0; applyStageTransform(); };
  document.getElementById('rotate-btn').onclick = () => { rotation = (rotation + 90) % 360; applyStageTransform(); };
  document.getElementById('fullscreen-btn').onclick = () => {
    const vc = document.getElementById('viewer-container');
    if (!document.fullscreenElement) vc.requestFullscreen?.();
    else document.exitFullscreen?.();
  };

  document.getElementById('undo-btn').onclick = () => {
    const imgId = wsData.images[currentPageIdx]?.id;
    const list = pageObjects.get(imgId);
    if (list && list.length) {
      pageRedoStacks.get(imgId).push(list.pop());
      redrawCanvas();
    }
  };
  document.getElementById('redo-btn').onclick = () => {
    const imgId = wsData.images[currentPageIdx]?.id;
    const redo = pageRedoStacks.get(imgId);
    if (redo && redo.length) {
      pageObjects.get(imgId).push(redo.pop());
      redrawCanvas();
    }
  };

  document.getElementById('save-ann-btn').onclick = () => saveCurrentPageAnnotation(false);
  document.getElementById('save-draft-btn').onclick = () => saveEvaluation(false);
  document.getElementById('publish-result-btn').onclick = publishResult;
  document.getElementById('whatsapp-share-btn').onclick = shareResultOnWhatsApp;
}

function getNormalizedPos(evt, canvas) {
  const rect = canvas.getBoundingClientRect();
  return [
    Math.max(0, Math.min(1, (evt.clientX - rect.left) / rect.width)),
    Math.max(0, Math.min(1, (evt.clientY - rect.top) / rect.height)),
  ];
}

function toolColor(tool) {
  if (tool === 'pen-green' || tool === 'check') return '#16a34a';
  if (tool === 'pen-blue') return '#2563eb';
  if (tool === 'highlighter') return '#facc15';
  return '#dc2626';
}

function bindCanvasPointerEvents() {
  const canvas = document.getElementById('ann-canvas');

  canvas.addEventListener('pointerdown', (e) => {
    if (!wsData || !wsData.images.length) return;
    const imgId = wsData.images[currentPageIdx].id;
    const list = pageObjects.get(imgId);
    const [nx, ny] = getNormalizedPos(e, canvas);
    const size = Number(document.getElementById('brush-size').value);

    if (activeTool === 'eraser') {
      // Remove nearest object within tolerance
      const idx = list.findIndex((o) => {
        if (o.points) return o.points.some(([px, py]) => Math.hypot(px - nx, py - ny) < 0.035);
        if (o.x !== undefined) return Math.hypot(o.x - nx, o.y - ny) < 0.05;
        if (o.x1 !== undefined) return nx >= Math.min(o.x1, o.x2) - 0.02 && nx <= Math.max(o.x1, o.x2) + 0.02 && ny >= Math.min(o.y1, o.y2) - 0.02 && ny <= Math.max(o.y1, o.y2) + 0.02;
        return false;
      });
      if (idx >= 0) {
        pageRedoStacks.get(imgId).push(list.splice(idx, 1)[0]);
        redrawCanvas();
      }
      return;
    }

    if (activeTool === 'check' || activeTool === 'cross') {
      list.push({ type: activeTool, x: nx, y: ny, color: toolColor(activeTool), size });
      pageRedoStacks.set(imgId, []);
      redrawCanvas();
      return;
    }

    if (activeTool === 'text') {
      const txt = prompt('Enter annotation text comment:');
      if (txt && txt.trim()) {
        list.push({ type: 'text', x: nx, y: ny, text: txt.trim(), color: '#dc2626', size });
        pageRedoStacks.set(imgId, []);
        redrawCanvas();
      }
      return;
    }

    isDrawing = true;
    canvas.setPointerCapture(e.pointerId);
    if (activeTool === 'rect' || activeTool === 'circle') {
      currentObj = { type: activeTool, x1: nx, y1: ny, x2: nx, y2: ny, color: '#dc2626', size };
    } else {
      currentObj = {
        type: activeTool === 'highlighter' ? 'highlighter' : 'pen',
        color: toolColor(activeTool),
        size,
        points: [[nx, ny]],
      };
    }
    list.push(currentObj);
    pageRedoStacks.set(imgId, []);
    redrawCanvas();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!isDrawing || !currentObj) return;
    const [nx, ny] = getNormalizedPos(e, canvas);
    if (currentObj.points) currentObj.points.push([nx, ny]);
    else { currentObj.x2 = nx; currentObj.y2 = ny; }
    redrawCanvas();
  });

  canvas.addEventListener('pointerup', () => { isDrawing = false; currentObj = null; });
}

function redrawCanvas() {
  const canvas = document.getElementById('ann-canvas');
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const imgId = wsData?.images[currentPageIdx]?.id;
  const objects = pageObjects.get(imgId) || [];

  for (const obj of objects) {
    ctx.save();
    ctx.strokeStyle = obj.color || '#dc2626';
    ctx.fillStyle = obj.color || '#dc2626';
    ctx.lineWidth = obj.size || 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (obj.type === 'pen' || obj.type === 'highlighter') {
      if (obj.type === 'highlighter') { ctx.globalAlpha = 0.35; ctx.lineWidth = (obj.size || 4) * 4; }
      if (obj.points && obj.points.length > 1) {
        ctx.beginPath();
        ctx.moveTo(obj.points[0][0] * w, obj.points[0][1] * h);
        for (let i = 1; i < obj.points.length; i++) ctx.lineTo(obj.points[i][0] * w, obj.points[i][1] * h);
        ctx.stroke();
      }
    } else if (obj.type === 'rect') {
      ctx.strokeRect(obj.x1 * w, obj.y1 * h, (obj.x2 - obj.x1) * w, (obj.y2 - obj.y1) * h);
    } else if (obj.type === 'circle') {
      const rx = Math.abs(obj.x2 - obj.x1) * w / 2;
      const ry = Math.abs(obj.y2 - obj.y1) * h / 2;
      ctx.beginPath();
      ctx.ellipse((obj.x1 + obj.x2) * w / 2, (obj.y1 + obj.y2) * h / 2, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (obj.type === 'check') {
      const cx = obj.x * w, cy = obj.y * h, s = 18;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx - s, cy); ctx.lineTo(cx - s * 0.25, cy + s * 0.75); ctx.lineTo(cx + s, cy - s * 0.8);
      ctx.stroke();
    } else if (obj.type === 'cross') {
      const cx = obj.x * w, cy = obj.y * h, s = 14;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx - s, cy - s); ctx.lineTo(cx + s, cy + s);
      ctx.moveTo(cx + s, cy - s); ctx.lineTo(cx - s, cy + s);
      ctx.stroke();
    } else if (obj.type === 'text') {
      ctx.font = `bold ${Math.max(14, (obj.size || 3) * 5)}px Inter, sans-serif`;
      ctx.fillText(obj.text || '', obj.x * w, obj.y * h);
    }
    ctx.restore();
  }
}

async function saveCurrentPageAnnotation(silent = false) {
  if (!wsData || !wsData.images.length) return;
  const imgId = wsData.images[currentPageIdx].id;
  try {
    await api.put(`/submissions/${wsData.submission_id}/annotations`, {
      answer_image_id: imgId,
      canvas_data: { version: 1, objects: pageObjects.get(imgId) || [] },
    });
    if (!silent) showToast('Page annotations saved.', 'success');
  } catch (err) {
    if (!silent) showToast(err.message, 'error');
  }
}

async function saveEvaluation(markEvaluated = false) {
  await saveCurrentPageAnnotation(true);
  const question_marks = [...document.querySelectorAll('.question-mark-row')].map((row) => ({
    exam_question_id: Number(row.dataset.qid),
    awarded_marks: parseFloat(row.querySelector('.q-mark-input').value) || 0,
    comment: row.querySelector('.q-comment-input').value.trim() || null,
  }));

  try {
    wsData = await api.put(`/submissions/${wsData.submission_id}/evaluation`, {
      question_marks,
      overall_comments: document.getElementById('fb-overall').value.trim() || null,
      strengths: document.getElementById('fb-strengths').value.trim() || null,
      areas_for_improvement: document.getElementById('fb-improve').value.trim() || null,
      suggestions: document.getElementById('fb-suggestions').value.trim() || null,
      private_notes: document.getElementById('fb-private').value.trim() || null,
      show_annotated_sheets: document.getElementById('show-annotated-toggle').checked,
      mark_as_evaluated: markEvaluated,
    });
    document.getElementById('eval-status-badge').innerHTML = statusBadge(wsData.status);
    showToast('Evaluation and marks saved successfully.', 'success');
    return true;
  } catch (err) {
    showToast(err.message, 'error');
    return false;
  }
}

async function publishResult() {
  if (!wsData) return;
  const isMcq = wsData.exam_type === 'mcq';
  const ok = await confirmDialog(
    isMcq ? 'Publish MCQ Result' : 'Publish Result',
    isMcq
      ? 'Publish this MCQ result to the student? They will receive a notification and unlock their score, answer breakdown, and official solution (if attached).'
      : 'Publish this evaluation to the student? They will receive a notification and immediately unlock their marks, feedback, official solution PDF (if attached), and (if enabled) annotated answer sheets.',
    'Publish Now'
  );
  if (!ok) return;

  if (!isMcq) {
    const saved = await saveEvaluation(false);
    if (!saved) return;
  }

  try {
    wsData = await api.post(`/submissions/${wsData.submission_id}/publish-result`, {
      show_annotated_sheets: isMcq ? false : document.getElementById('show-annotated-toggle').checked,
    });
    document.getElementById('eval-status-badge').innerHTML = statusBadge(wsData.status);
    const pubBtn = document.getElementById('publish-result-btn');
    if (pubBtn) pubBtn.textContent = '✅ Published (Re-publish)';
    showToast(isMcq ? 'MCQ result published to student!' : 'Result published to student!', 'success');
    if (isMcq) {
      await renderMcqEvaluationView(wsData.submission_id);
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}


function shareResultOnWhatsApp() {
  if (!wsData) return;
  let obtained = 0;
  let max = wsData.total_max_marks || 0;
  let pct = 0;
  let grade = wsData.grade || 'F';
  if (wsData.exam_type === 'mcq') {
    const src = mcqReviewCache || wsData;
    obtained = src.total_obtained_marks ?? 0;
    max = src.total_max_marks ?? max;
    pct = src.percentage ?? 0;
    grade = src.grade || computeGradeJS(pct);
  } else {
    let sum = 0;
    document.querySelectorAll('.q-mark-input').forEach((inp) => {
      const v = parseFloat(inp.value);
      if (!isNaN(v)) sum += v;
    });
    obtained = Math.round(sum * 100) / 100;
    pct = max > 0 ? Math.min(100, Math.round((obtained / max) * 10000) / 100) : 0;
    grade = computeGradeJS(pct);
  }
  const overall = (document.getElementById('fb-overall')?.value || wsData.overall_comments || '').trim();
  const resultUrl = wsData.result_id
    ? `${window.location.origin}/pages/student-results.html?result_id=${wsData.result_id}`
    : `${window.location.origin}/pages/student-results.html`;

  const lines = [
    `*ExamFlow Result Update*`,
    `Student: ${wsData.student_name}`,
    `Exam: ${wsData.exam_title} (${wsData.exam_subject})`,
    `Marks: *${obtained} / ${max}* (${pct}%, Grade: *${grade}*)`,
  ];
  if (overall) lines.push(`Teacher Comment: ${overall}`);
  lines.push(`View full checked sheet & feedback: ${resultUrl}`);

  const rawPhone = (wsData.student_phone || '').replace(/[^\d]/g, '');
  let phone = rawPhone;
  if (phone.length === 11 && phone.startsWith('01')) phone = '88' + phone;
  const waUrl = phone
    ? `https://wa.me/${phone}?text=${encodeURIComponent(lines.join('\n'))}`
    : `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
  window.open(waUrl, '_blank', 'noopener');
}
