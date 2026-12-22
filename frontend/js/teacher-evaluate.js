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

async function loadWorkspace(subId) {
  try {
    wsData = await api.get(`/submissions/${subId}/evaluation`);
    document.getElementById('eval-exam-title').textContent = wsData.exam_title;
    document.getElementById('eval-student-meta').textContent =
      ` • ${wsData.student_name} (${wsData.student_id_number || 'Student'})`;
    document.getElementById('eval-status-badge').innerHTML = statusBadge(wsData.status);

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
  const ok = await confirmDialog(
    'Publish Result',
    'Publish this evaluation to the student? They will immediately see their marks, feedback, and (if enabled) annotated answer sheets.',
    'Publish Now'
  );
  if (!ok) return;
  const saved = await saveEvaluation(true);
  if (!saved) return;
  try {
    wsData = await api.post(`/submissions/${wsData.submission_id}/publish-result`, {
      show_annotated_sheets: document.getElementById('show-annotated-toggle').checked,
    });
    document.getElementById('eval-status-badge').innerHTML = statusBadge(wsData.status);
    showToast('Result published to student!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}


function shareResultOnWhatsApp() {
  if (!wsData) return;
  let sum = 0;
  document.querySelectorAll('.q-mark-input').forEach((inp) => {
    const v = parseFloat(inp.value);
    if (!isNaN(v)) sum += v;
  });
  const obtained = Math.round(sum * 100) / 100;
  const max = wsData.total_max_marks || 0;
  const pct = max > 0 ? Math.min(100, Math.round((obtained / max) * 10000) / 100) : 0;
  const grade = computeGradeJS(pct);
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
