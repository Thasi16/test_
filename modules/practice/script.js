(async function(){'use strict';
  if (window.SH) { try { await window.SH.ready; } catch (error) { return; } }
  const SH = window.SH;
  if (!SH) return;
  const list = document.querySelector('.m-practice .practice-page');
  const session = document.querySelector('.m-practice .practice-session');
  const keys = ['handshape', 'location', 'orientation', 'movement', 'expression'];

  if (list) {
    const choices = Array.from(list.querySelectorAll('.practice-choice'));
    let mode = 'all';
    function paintList() {
      const counts = new Map();
      SH.store.practiceLog().forEach((entry) => counts.set(entry.slug, (counts.get(entry.slug) || 0) + 1));
      let visible = 0;
      choices.forEach((choice) => {
        const slug = choice.dataset.slug;
        const count = counts.get(slug) || 0;
        const show = mode === 'all' || (mode === 'seen' && SH.store.isSignSeen(slug))
          || (mode === 'favorites' && SH.store.isFavorite(slug)) || (mode === 'unpractised' && count === 0);
        choice.hidden = !show;
        if (show) visible += 1;
        const label = choice.querySelector('[data-practice-count]');
        label.hidden = false;
        label.textContent = SH.t('practice.attempts', { n: count });
      });
      list.querySelectorAll('[data-practice-group]').forEach((group) => {
        group.hidden = !group.querySelector('.practice-choice:not([hidden])');
      });
      list.querySelector('[data-empty]').hidden = visible !== 0;
      const result = list.querySelector('[data-result-count]');
      result.hidden = false;
      result.textContent = SH.t('practice.results', { n: visible });
    }
    list.querySelector('[data-filters]').hidden = false;
    list.querySelectorAll('[data-filter]').forEach((button) => button.addEventListener('click', () => {
      mode = button.dataset.filter;
      list.querySelectorAll('[data-filter]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
      paintList();
    }));
    window.addEventListener('sh:store', paintList);
    paintList();
  }

  if (!session) return;
  const find = (selector) => session.querySelector(selector);
  const slug = session.dataset.slug;
  const camera = find('[data-camera]');
  const startCamera = find('[data-camera-start]');
  const stopButton = find('[data-camera-stop]');
  const mirrorButton = find('[data-mirror]');
  const cameraStatus = find('[data-camera-status]');
  const countdown = find('[data-countdown]');
  const roundStart = find('[data-round-start]');
  const countdownCancel = find('[data-countdown-cancel]');
  const saved = find('[data-saved]');
  const reference = find('[data-reference]');
  let stream = null;
  let requestId = 0;
  let cameraTimer = null;
  let countdownTimer = null;
  let leaving = false;
  let practiceId = crypto.randomUUID();

  function cancelCountdown() {
    clearTimeout(countdownTimer);
    countdownTimer = null;
    countdown.hidden = true;
    countdown.classList.remove('is-ready');
    countdown.textContent = '';
    roundStart.disabled = false;
    countdownCancel.hidden = true;
  }

  function resetChecklist() {
    keys.forEach((key) => { find('[data-check="' + key + '"]').checked = false; });
  }

  function stopCamera(message = 'practice.camera.off') {
    requestId += 1;
    aiClear();
    clearTimeout(cameraTimer);
    cameraTimer = null;
    const previousStream = stream;
    stream = null;
    document.documentElement.classList.remove('is-camera-on');
    if (previousStream) previousStream.getTracks().forEach((track) => track.stop());
    camera.pause();
    camera.srcObject = null;
    camera.hidden = true;
    find('[data-camera-off]').hidden = false;
    find('[data-camera-live]').hidden = true;
    startCamera.hidden = false;
    startCamera.disabled = false;
    stopButton.hidden = true;
    stopButton.textContent = SH.t('practice.camera.stop');
    mirrorButton.disabled = true;
    aiPaint();
    aiStatus.textContent = '';
    cameraStatus.textContent = SH.t(message);
  }

  function cameraError(error) {
    if (error && ['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(error.name)) return 'practice.camera.denied';
    if (error && ['NotFoundError', 'DevicesNotFoundError', 'OverconstrainedError'].includes(error.name)) return 'practice.camera.missing';
    if (error && ['NotReadableError', 'TrackStartError', 'AbortError'].includes(error.name)) return 'practice.camera.busy';
    return 'practice.camera.error';
  }

  startCamera.addEventListener('click', async () => {
    if (stream || startCamera.disabled) return;
    if (!window.isSecureContext) { stopCamera('practice.camera.insecure'); return; }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      stopCamera('practice.camera.unsupported'); return;
    }
    const currentRequest = ++requestId;
    startCamera.disabled = true;
    stopButton.hidden = false;
    stopButton.textContent = SH.t('practice.camera.cancel');
    cameraStatus.textContent = SH.t('practice.camera.pending');
    cameraTimer = setTimeout(() => {
      if (currentRequest === requestId) stopCamera('practice.camera.timeout');
    }, 15000);
    try {
      const incoming = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: 'user' }, audio: false,
      });
      if (currentRequest !== requestId || leaving || document.hidden) {
        incoming.getTracks().forEach((track) => track.stop());
        return;
      }
      clearTimeout(cameraTimer);
      cameraTimer = null;
      stream = incoming;
      document.documentElement.classList.add('is-camera-on');
      camera.srcObject = incoming;
      camera.muted = true;
      camera.volume = 0;
      camera.hidden = false;
      find('[data-camera-off]').hidden = true;
      find('[data-camera-live]').hidden = false;
      startCamera.hidden = true;
      stopButton.textContent = SH.t('practice.camera.stop');
      mirrorButton.disabled = false;
      aiPaint();
      cameraStatus.textContent = SH.t('practice.camera.live');
      incoming.getVideoTracks().forEach((track) => track.addEventListener('ended', () => {
        if (stream === incoming) stopCamera('practice.camera.ended');
      }));
      await camera.play();
      if (stream !== incoming) return;
      camera.parentElement.style.aspectRatio = String(Math.max(camera.videoWidth / camera.videoHeight, 0.75));
      aiOpen();
    } catch (error) {
      if (currentRequest === requestId) stopCamera(cameraError(error));
    }
  });
  stopButton.addEventListener('click', () => stopCamera());
  mirrorButton.addEventListener('click', () => {
    const mirrored = camera.classList.toggle('practice-is-mirrored');
    aiOverlay.classList.toggle('practice-is-mirrored', mirrored);
    mirrorButton.setAttribute('aria-pressed', String(mirrored));
  });

  roundStart.addEventListener('click', () => {
    cancelCountdown();
    saved.textContent = '';
    countdown.hidden = false;
    function ready() {
      countdownTimer = null;
      countdown.classList.add('is-ready');
      countdown.textContent = SH.t('practice.round.perform');
      roundStart.disabled = false;
      countdownCancel.hidden = true;
    }
    if (!find('[data-countdown-enabled]').checked) { ready(); return; }
    roundStart.disabled = true;
    countdownCancel.hidden = false;
    let number = 3;
    function tick() {
      countdown.textContent = SH.t('practice.countdown.number', { n: number });
      countdownTimer = setTimeout(() => {
        number -= 1;
        if (number > 0) tick();
        else ready();
      }, 1000);
    }
    tick();
  });
  countdownCancel.addEventListener('click', cancelCountdown);
  find('[data-countdown-enabled]').addEventListener('change', cancelCountdown);
  find('[data-retry]').addEventListener('click', () => {
    cancelCountdown();
    resetChecklist();
    saved.textContent = SH.t('practice.retry.ready');
  });

  function paintHistory() {
    const attempts = SH.store.practiceLog().filter((entry) => entry.slug === slug);
    const entries = attempts.slice().reverse().slice(0, 10);
    // Lượt ký giống từ khác không tính là điểm cao nhất của từ này.
    const scores = attempts.filter((entry) => entry.ai && !entry.ai.other).map((entry) => entry.ai.total);
    const best = find('[data-history-best]');
    best.hidden = scores.length === 0;
    best.textContent = scores.length ? SH.t('practice.history.best', { score: percent(Math.max(...scores)) }) : '';
    const history = find('[data-history]');
    history.replaceChildren();
    const formatter = new Intl.DateTimeFormat(SH.locale === 'en' ? 'en-GB' : 'vi-VN', {
      dateStyle: 'medium', timeStyle: 'short',
    });
    entries.forEach((entry) => {
      const item = document.createElement('li');
      const time = document.createElement('time');
      const date = new Date(entry.at);
      if (Number.isNaN(date.getTime())) time.textContent = SH.t('practice.history.unknown_time');
      else {
        time.dateTime = date.toISOString();
        time.textContent = formatter.format(date);
      }
      const score = document.createElement('strong');
      if (entry.ai) {
        score.textContent = SH.t(entry.ai.passed ? 'practice.history.ai.passed'
          : entry.ai.other ? 'practice.history.ai.other' : 'practice.history.ai.failed', { score: percent(entry.ai.total), word: entry.ai.other });
        score.className = entry.ai.passed ? 'is-good' : 'is-low';
      } else {
        const n = keys.filter((key) => entry.checklist && entry.checklist[key] === true).length;
        score.textContent = SH.t('practice.history.score', { n });
      }
      item.append(time, score);
      history.appendChild(item);
    });
    const empty = find('[data-history-empty]');
    empty.hidden = entries.length !== 0;
    empty.textContent = SH.t('practice.history.empty');
  }

  find('[data-save]').addEventListener('click', async () => {
    const button = find('[data-save]');
    if (button.disabled) return;
    button.disabled = true;
    const checklist = {};
    keys.forEach((key) => { checklist[key] = find('[data-check="' + key + '"]').checked; });
    const ok = await SH.store.addPractice(slug, checklist, practiceId);
    button.disabled = false;
    if (!ok) return;
    practiceId = crypto.randomUUID();
    cancelCountdown();
    resetChecklist();
    saved.textContent = SH.t('practice.saved', { n: keys.filter((key) => checklist[key]).length });
  });
  window.addEventListener('sh:store', (event) => {
    if (event.detail && event.detail.type === 'reset') {
      cancelCountdown();
      resetChecklist();
      saved.textContent = '';
    }
    paintHistory();
  });

  if (reference) {
    reference.muted = true;
    reference.volume = 0;
    reference.addEventListener('volumechange', () => {
      if (!reference.muted) reference.muted = true;
      if (reference.volume !== 0) reference.volume = 0;
    });
    find('[data-video-controls]').hidden = false;
    session.querySelectorAll('[data-rate]').forEach((button) => button.addEventListener('click', () => {
      reference.playbackRate = Number(button.dataset.rate);
    }));
    reference.addEventListener('ratechange', () => session.querySelectorAll('[data-rate]').forEach((button) => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.rate) === reference.playbackRate));
    }));
    find('[data-loop]').addEventListener('click', (event) => {
      reference.loop = !reference.loop;
      event.currentTarget.setAttribute('aria-pressed', String(reference.loop));
    });
    function missingReference() {
      reference.pause();
      reference.hidden = true;
      find('[data-reference-missing]').hidden = false;
      find('[data-video-controls]').hidden = true;
    }
    reference.addEventListener('error', missingReference);
    if (reference.error) missingReference();
  }

  // AI chạy trong trình duyệt (frontend/public/assets/ai): hình camera không rời máy người học.
  // Bật camera thì mở AI và vẽ khung xương; Ghi hình mới nhận diện và chấm điểm.
  const ai = find('[data-ai]');
  const aiSupported = ai.dataset.aiSupported === 'true';
  const aiOverlay = find('[data-ai-overlay]');
  const aiLive = find('[data-ai-live]');
  const aiProgress = find('[data-ai-progress]');
  const aiStatus = find('[data-ai-status]');
  const aiResult = find('[data-ai-result]');
  const aiRecord = find('[data-ai-record]');
  const aiCountdown = find('[data-ai-countdown]');
  const aiCountdownNumber = find('[data-ai-countdown-number]');
  const aiRecording = find('[data-ai-recording]');
  const score = find('[data-ai-score]');
  const replayButton = find('[data-score-replay]');
  const aiLang = SH.locale === 'en' ? 'en' : 'vi';
  let aiParts = null, tracker = null, sample = null;
  let aiReady = false, aiBusy = false, aiWaiting = false, aiGeneration = 0, graded = null, stopReplay = () => {};
  const megabytes = (bytes) => (bytes / 1e6).toFixed(0);
  const aiSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function aiPaint() {
    aiRecord.hidden = !aiSupported;
    aiRecord.disabled = aiBusy || !aiReady || !stream || !stream.active;
    mirrorButton.disabled = !stream || !stream.active;
  }
  function aiStop() {
    aiGeneration += 1;
    aiCountdown.hidden = aiRecording.hidden = true;
    aiBusy = aiWaiting = false;
    aiPaint();
  }
  // Tắt camera: bỏ lượt đang ghi, giữ AI đã mở để lần bật sau nhanh hơn.
  function aiClear() {
    aiStop();
    aiReady = false;
    aiTimes = []; aiSpeed = '';
    aiOverlay.hidden = aiLive.hidden = aiProgress.hidden = true;
    if (tracker) tracker.leave();
    aiPaint();
  }
  function hideResult() {
    stopReplay();
    graded = null;
    aiResult.hidden = score.hidden = find('[data-score-compare]').hidden = true;
    replayButton.setAttribute('aria-expanded', 'false');
    replayButton.textContent = SH.t('practice.score.replay.open');
  }

  let aiTimes = [], aiSpeed = '', aiSpeedAt = 0;
  function aiPoints(points) {
    if (!stream) return;
    const now = performance.now();
    aiTimes = aiTimes.filter((time) => now - time < 1000);
    aiTimes.push(now);
    if (now - aiSpeedAt > 500) {
      aiSpeedAt = now;
      aiSpeed = ' · ' + SH.t('practice.ai.live.speed', { n: aiTimes.length, device: tracker.delegate });
    }
    const shoulders = points[11][2] > 0.5 && points[12][2] > 0.5;
    const hands = (points[33][2] > 0) + (points[54][2] > 0);
    aiOverlay.hidden = aiLive.hidden = false;
    const text = SH.t(!shoulders ? 'practice.ai.live.body' : hands ? 'practice.ai.live.hands' : 'practice.ai.live.ready', { n: hands }) + aiSpeed;
    if (aiLive.textContent !== text) aiLive.textContent = text;
  }

  async function aiOpen() {
    if (!aiSupported) return;
    const current = stream;
    aiStatus.textContent = SH.t('practice.ai.opening');
    try {
      aiParts = aiParts || await Promise.all(['engine', 'score', 'replay'].map((name) => import('/assets/ai/' + name + '.js')))
        .then(([engine, scoring, replay]) => ({ ...engine, ...scoring, ...replay }));
      tracker = tracker || aiParts.createTracker({ camera, overlay: aiOverlay, on: {
        progress(received, total) {
          if (!stream) return;
          aiProgress.hidden = false;
          aiProgress.value = received / total;
          aiStatus.textContent = SH.t('practice.ai.downloading', { n: megabytes(received), total: megabytes(total) });
        },
        points: aiPoints,
        result: aiShow,
        error() { aiStop(); aiStatus.textContent = SH.t('practice.ai.retry'); },
        switching() { aiStop(); aiReady = false; aiPaint(); aiStatus.textContent = SH.t('practice.ai.switching'); },
        switched() { if (!stream) return; aiReady = true; aiPaint(); aiStatus.textContent = SH.t('practice.ai.ready'); },
        failed() { aiClear(); aiStatus.textContent = SH.t('practice.ai.failed'); },
      } });
      const loadSample = async () => {
        if (sample || ai.dataset.aiScored !== 'true') return;
        const response = await fetch('/assets/ai/model/samples/' + encodeURIComponent(slug) + '.json', { cache: 'no-cache' });
        if (!response.ok) throw new Error('download_failed');
        sample = await response.json();
      };
      await Promise.all([tracker.load(), loadSample()]);
      if (!current || current !== stream) return;
      aiProgress.hidden = true;
      tracker.watch(stream);
      aiReady = true;
      aiPaint();
      aiStatus.textContent = SH.t('practice.ai.ready');
    } catch (error) {
      console.warn('Browser AI:', error);
      if (!current || current !== stream) return;
      aiProgress.hidden = true;
      aiStatus.textContent = SH.t('practice.ai.failed');
    }
  }

  aiRecord.addEventListener('click', async () => {
    if (aiRecord.disabled) return;
    aiStop(); cancelCountdown(); hideResult();
    aiBusy = true; aiPaint();
    const generation = aiGeneration;
    aiCountdown.hidden = false;
    aiStatus.textContent = SH.t('practice.ai.prepare');
    for (const number of [3, 2, 1]) {
      aiCountdownNumber.textContent = String(number);
      await aiSleep(1000);
      if (generation !== aiGeneration) return;
    }
    aiCountdown.hidden = true;
    aiRecording.hidden = false;
    aiStatus.textContent = SH.t('practice.ai.recording', { n: aiParts.SECONDS });
    tracker.begin();
    await aiSleep(aiParts.SECONDS * 1000);
    if (generation !== aiGeneration) return;
    aiRecording.hidden = true;
    aiWaiting = true;
    tracker.finish();
    aiStatus.textContent = SH.t('practice.ai.running');
  });

  const percent = (value) => new Intl.NumberFormat(aiLang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value) + '%';
  function scoreRows(target, rows) {
    target.replaceChildren(...rows.flatMap(([name, value]) => {
      const term = document.createElement('dt'), detail = document.createElement('dd');
      term.textContent = name;
      detail.textContent = percent(value);
      detail.className = value < aiParts.PASS ? 'is-low' : 'is-good';
      return [term, detail];
    }));
  }

  // Chỉ gửi con số; hình camera và khung xương vẫn ở trên máy người học.
  async function saveScore(value) {
    if (!SH.store.savesAiScores()) return;
    const round = (number) => Math.round(number * 10) / 10;
    const generation = aiGeneration;
    aiStatus.textContent = SH.t('practice.ai.saving');
    const ok = await SH.store.addAiScore(slug, { total: round(value.total), hand: round(value.hand),
      position: round(value.position), passed: value.passed, other: value.other || null });
    if (generation === aiGeneration) aiStatus.textContent = SH.t(ok ? 'practice.ai.saved' : 'practice.ai.save_failed');
  }

  function aiShow(result) {
    if (!aiWaiting) return;
    aiStop();
    const same = (a, b) => a.normalize('NFC') === b.normalize('NFC');
    const text = ({ word, probability }) => word + ' (' + Math.round(probability * 100) + '%)';
    const [first, ...others] = result.best, sure = first.probability >= 0.5, target = ai.dataset.aiGloss;
    const match = sure && same(first.word, target);
    aiResult.classList.toggle('is-match', match);
    find('[data-ai-answer]').textContent = sure
      ? SH.t('practice.ai.result', { word: text(first) }) + ' ' + SH.t(match ? 'practice.ai.match' : 'practice.ai.different', { word: target })
      : SH.t('practice.ai.unsure');
    const rest = (sure ? others : result.best).filter(({ probability }) => probability >= 0.05);
    find('[data-ai-others]').textContent = match || !rest.length ? '' : SH.t('practice.ai.others', { words: rest.map(text).join(', ') });
    const advice = aiParts.adviceFor(result);
    find('[data-ai-tip]').textContent = advice ? SH.t('practice.ai.tip.' + advice) : '';
    aiResult.hidden = false;
    aiStatus.textContent = SH.t('practice.ai.done');
    if (sample) showScore(sample, result);
  }

  function showScore(sign, result) {
    const value = aiParts.grade(sign, aiParts.prepare(result.points), result.best[0], aiLang);
    if (value.problem) { find('[data-ai-tip]').textContent = value.problem; return; }
    graded = { ...value, sign };
    // Điểm đạt mà nhận diện chưa chắc thì nói rõ cả hai, tránh hai câu trái nhau.
    if (value.passed && result.best[0].probability < 0.5) find('[data-ai-answer]').textContent = SH.t('practice.ai.unsure_passed');
    score.classList.toggle('is-passed', value.passed);
    find('[data-score-total]').textContent = percent(value.total);
    find('[data-score-verdict]').textContent = SH.t(value.passed ? 'practice.score.passed' : value.other ? 'practice.score.other' : 'practice.score.failed', { n: aiParts.PASS });
    scoreRows(find('[data-score-parts]'), [[SH.t('practice.score.hand'), value.hand], [SH.t('practice.score.position'), value.position]]);
    scoreRows(find('[data-score-fingers]'), aiParts.fingerNames(aiLang).map((name, i) => [name, value.fingers[i]]));
    find('[data-score-notes]').replaceChildren(...value.notes.map((note) => {
      const item = document.createElement('li');
      item.textContent = note;
      return item;
    }));
    score.hidden = false;
    saveScore(value);
  }

  replayButton.addEventListener('click', () => {
    const compare = find('[data-score-compare]'), open = compare.hidden;
    stopReplay();
    compare.hidden = !open;
    replayButton.setAttribute('aria-expanded', String(open));
    replayButton.textContent = SH.t(open ? 'practice.score.replay.close' : 'practice.score.replay.open');
    if (open && graded) stopReplay = aiParts.playReplay(find('[data-score-canvas]'), graded, sample.fps);
  });

  // Phím Space bật camera rồi ghi hình; đang gõ chữ hoặc đang chọn nút khác thì giữ nguyên.
  document.addEventListener('keydown', (event) => {
    if (!aiSupported || event.code !== 'Space' || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (document.querySelector('dialog[open]')) return;
    const main = stream ? aiRecord : startCamera;
    const control = event.target.closest('input, textarea, select, video, button, a, summary, [role="button"], [contenteditable]');
    if (control && control !== main) return;
    event.preventDefault();
    if (event.repeat || main.disabled) return;
    if (control) control.blur(); // nhả phím không bấm nút thêm lần nữa
    main.click();
    camera.parentElement.scrollIntoView({ block: 'nearest' });
  });
  // Bấm chuột xong thì bỏ chọn nút, để Space sau đó là ghi hình.
  session.addEventListener('click', (event) => {
    const button = event.detail && event.target.closest('button');
    if (button) button.blur();
  });
  aiPaint();

  function suspend() {
    stopCamera();
    cancelCountdown();
    if (reference) reference.pause();
  }
  window.addEventListener('pagehide', () => { leaving = true; suspend(); stopReplay(); if (tracker) tracker.close(); });
  window.addEventListener('pageshow', () => { leaving = false; });
  document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); });
  find('[data-camera-controls]').hidden = false;
  find('[data-round-controls]').hidden = false;
  find('[data-save-actions]').hidden = false;
  paintHistory();
})();
