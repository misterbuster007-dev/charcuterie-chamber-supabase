import { supabase } from './supabaseClient.js';
import { beginVoiceAction, clarifyVoiceCut, normalizeVoiceName, resolveVoicePreset } from './voiceActions.js?v=voice-followups';
import { computeCutMetrics, computeFermentationInfo, computeFridgeScheduleInfo, getFermentationStart, getLatestCutWeight, parseIsoDateOnly } from './curingMath.js';
import { parseVoiceCommand } from './voiceCommands.js?v=voice-followups';
import { createBrowserSpeech } from './browserSpeech.js';

const zones = { fridge: 'EQ Fridge', curing: 'Curing', fermentation: 'Fermentation' };
const maxRecordingMs = 12000;
const endOfSpeechMs = 1400;

export function bindVoiceAssistant({ getCuts, logWeight, moveCut, createCut }) {
  const dialog = document.getElementById('voice-assistant');
  const form = document.getElementById('voice-command-form');
  const command = document.getElementById('voice-command');
  const recordButton = document.getElementById('btn-voice-record');
  const sendButton = document.getElementById('btn-voice-send');
  const status = document.getElementById('voice-status');
  const source = document.getElementById('voice-source');
  const options = document.getElementById('voice-options');
  let pending = null;
  let pendingWeight = null;
  let pendingCreate = null;
  let confirmPending = null;
  let recorder = null;
  let browserSpeech = null;
  const nativeApp = window.Capacitor?.isNativePlatform?.() === true;
  const nativeSpeech = nativeApp ? window.Capacitor?.Plugins?.ChamberSpeech : null;
  const nativeRecognition = typeof nativeSpeech?.listen === 'function';
  let nativeListening = false;
  const browserConversation = !nativeApp && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  let conversation = false;
  let spokenReply = null;
  let replyStarted = false;
  let busy = false;
  let generation = 0;

  function setBusy(value) {
    busy = value;
    recordButton.disabled = value && !conversation;
    sendButton.disabled = value || Boolean(recorder);
    for (const button of options.querySelectorAll('button')) button.disabled = value;
  }

  function option(label, choose) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-secondary';
    button.textContent = label;
    button.addEventListener('click', choose);
    options.append(button);
  }

  function describeCut(cut) {
    const starting = Number(cut.start_weight_g) || Number(cut.green_weight_g);
    const current = Number(cut.current_weight_g);
    return [cut.name, starting > 0 ? `${starting} g start` : '', current > 0 ? `${current} g now` : '', zones[cut.zone], cut.start_date]
      .filter(Boolean).join(' · ');
  }

  function showCutStatus(cut) {
    const weight = getLatestCutWeight(cut, cut.logs);
    let progress;
    if (cut.zone === 'fermentation') {
      progress = computeFermentationInfo(cut)?.checkLabel;
    } else if (cut.zone === 'fridge') {
      progress = computeFridgeScheduleInfo(cut).countdownLabel;
    } else {
      const { lossPct } = computeCutMetrics(cut, cut.logs);
      if (Number(cut.start_weight_g) > 0 && weight > 0) progress = `${lossPct.toFixed(1)}% weight loss`;
    }
    status.textContent = [cut.name, zones[cut.zone], weight > 0 ? `${weight} grams now` : 'No weight logged', progress]
      .filter(Boolean).join('. ');
    speak(status.textContent);
  }

  function speak(text) {
    if (!nativeSpeech && !window.speechSynthesis) return;
    spokenReply = { text };
    replyStarted = false;
    window.speechSynthesis?.cancel();
    playReply();
  }

  function playReply() {
    if (!spokenReply || replyStarted || browserSpeech || nativeListening || recorder) return;
    const reply = spokenReply;
    replyStarted = true;
    const finish = () => {
      if (spokenReply !== reply) return;
      spokenReply = null;
      listenAgain();
    };
    if (nativeSpeech) {
      nativeSpeech.speak({ text: reply.text }).then(finish, finish);
    } else {
      const utterance = new SpeechSynthesisUtterance(reply.text);
      utterance.onend = utterance.onerror = finish;
      window.speechSynthesis.speak(utterance);
    }
  }

  function listenAgain() {
    if (conversation && dialog.open && !busy && !spokenReply && !browserSpeech && !nativeListening && !recorder) startMicrophone();
  }

  function endConversation() {
    conversation = false;
    const speech = browserSpeech;
    browserSpeech = null;
    nativeListening = false;
    speech?.abort();
    spokenReply = null;
    nativeSpeech?.stop().catch(() => {});
    window.speechSynthesis?.cancel();
    const capture = recorder;
    recorder = null;
    if (capture?.state === 'recording') capture.stop();
    dialog.removeAttribute('data-listening');
    recordButton.textContent = 'Start listening';
  }

  function renderPending() {
    confirmPending = null;
    options.replaceChildren();
    const { action, candidates, stage, cutId } = pending;
    const summary = action.type === 'cut_status' ? 'Check status' : action.type === 'log_weight'
      ? `Log ${action.weightG} g${action.date ? ` on ${action.date}` : ''}`
      : `Move to ${zones[action.zone]}`;
    if (stage === 'identify-cut') {
      status.textContent = pending.noMatch
        ? 'That description did not match. Try a name, weight, or chamber.'
        : candidates.length ? `${summary}. Which cut?` : `${summary}. No matching cut. Try another name or starting weight.`;
      for (const [index, cut] of candidates.entries()) {
        option(`${index + 1}. ${describeCut(cut)}`, () => {
          pending = clarifyVoiceCut(pending, { cutId: cut.id });
          renderPending();
        });
      }
      const topChoices = candidates.slice(0, 3).map((cut, index) => `Option ${index + 1}, ${describeCut(cut)}`);
      speak([status.textContent, ...topChoices].join('. '));
      return;
    }

    if (action.type === 'cut_status') {
      pending = null;
      showCutStatus(candidates[0]);
      return;
    }
    status.textContent = `${summary} for ${describeCut(candidates[0])}?`;
    speak(`${status.textContent} Say yes to confirm or no to cancel.`);
    confirmPending = async () => {
      if (busy) return;
      const current = getCuts().find(cut => cut.id === cutId && cut.status === 'active');
      if (!current) {
        status.textContent = 'This cut is no longer active. Start a new command.';
        options.replaceChildren();
        pending = null;
        return;
      }
      setBusy(true);
      const currentGeneration = generation;
      try {
        if (action.type === 'log_weight') {
          await logWeight(current, action);
          if (currentGeneration !== generation) return;
          status.textContent = `Logged ${action.weightG} g for ${current.name}.`;
          speak(status.textContent);
        } else {
          dialog.close();
          moveCut(current, action.zone);
        }
        pending = null;
        confirmPending = null;
        options.replaceChildren();
      } catch (error) {
        if (currentGeneration === generation) status.textContent = error.message || 'Could not save the command.';
      } finally {
        if (currentGeneration === generation) setBusy(false);
      }
    };
    option('Confirm', confirmPending);
    option('Cancel command', () => {
      pending = null;
      confirmPending = null;
      options.replaceChildren();
      status.textContent = 'Command canceled.';
    });
  }

  function showNextDue(zone) {
    const due = getCuts().filter(cut => cut.status === 'active' && (!zone || cut.zone === zone))
      .flatMap(cut => {
        if (cut.zone === 'fridge') {
          const date = parseIsoDateOnly(cut.ready_date);
          return date ? [{ cut, at: date.getTime(), label: computeFridgeScheduleInfo(cut).countdownLabel }] : [];
        }
        if (cut.zone === 'fermentation') {
          const start = getFermentationStart(cut);
          const timing = computeFermentationInfo(cut);
          return start ? [{ cut, at: start.getTime() + timing.targetHours * 3600000, label: timing.checkLabel }] : [];
        }
        return [];
      })
      .sort((a, b) => a.at - b.at)
      .slice(0, 3);
    status.textContent = due.length
      ? due.map(({ cut, label }) => `${cut.name} · ${zones[cut.zone]} · ${label}`).join('\n')
      : 'No matching cuts have a scheduled check.';
    speak(status.textContent);
  }

  async function requestVoice(body) {
    const { data, error } = await supabase.functions.invoke('voice-intent', { body });
    if (!error) return data;
    const detail = await error.context?.json?.().catch(() => null);
    throw new Error(detail?.error || 'The voice service could not be reached.');
  }

  function prepareCreation(intent) {
    pending = null;
    pendingWeight = null;
    confirmPending = null;
    options.replaceChildren();
    const providedName = String(intent.cutName || '').trim();
    if (!providedName || !(intent.weightG > 0)) {
      pendingCreate = { ...intent, cutName: providedName };
      status.textContent = providedName ? `What is the starting weight for ${providedName}?` : 'What should I call the cut?';
      speak(status.textContent);
      return;
    }

    pendingCreate = null;
    const preset = resolveVoicePreset(providedName);
    const name = preset?.name || providedName;
    const zone = intent.zone || preset?.zone || 'fridge';
    const next = { id: crypto.randomUUID(), logId: crypto.randomUUID(), name, zone,
      cutType: preset?.cutType, weightG: intent.weightG };
    status.textContent = `Create ${name} at ${intent.weightG} g in ${zones[zone]}?`;
    speak(`${status.textContent} Say yes to confirm or no to cancel.`);
    confirmPending = async () => {
      if (busy) return;
      const currentGeneration = generation;
      setBusy(true);
      try {
        await createCut(next);
        if (currentGeneration !== generation) return;
        confirmPending = null;
        options.replaceChildren();
        status.textContent = `Created ${name} in ${zones[zone]}.`;
        speak(status.textContent);
      } catch (error) {
        if (currentGeneration === generation) {
          status.textContent = error.message || 'Could not create the cut.';
          speak(status.textContent);
        }
      } finally {
        if (currentGeneration === generation) setBusy(false);
      }
    };
    option('Create Cut', confirmPending);
    option('Cancel command', () => {
      confirmPending = null;
      options.replaceChildren();
      status.textContent = 'Command canceled.';
      speak(status.textContent);
    });
  }

  function applyIntent(intent) {
    if (intent.type === 'create_cut') return prepareCreation(intent);
    if (intent.type === 'log_weight' && !(intent.weightG > 0) && intent.cutName) {
      intent = { ...intent, type: 'request_weight' };
    }
    if (intent.type === 'request_weight') {
      pending = null;
      confirmPending = null;
      pendingWeight = intent;
      options.replaceChildren();
      status.textContent = intent.referenceWeightG != null
        ? `What is the new weight for ${intent.cutName}? I’ll match ${intent.referenceWeightG} grams against the starting and latest weights.`
        : `What is the new weight for ${intent.cutName}${intent.startingWeightG != null ? `, starting weight ${intent.startingWeightG} grams` : ''}?`;
      speak(status.textContent);
      return;
    }
    if (intent.type === 'supply_weight') {
      intent = { ...pendingWeight, type: 'log_weight', weightG: intent.weightG };
    }
    pendingWeight = null;
    if (intent.type === 'next_due') {
      pending = null;
      options.replaceChildren();
      confirmPending = null;
      showNextDue(intent.zone);
    } else if (intent.type === 'identify_cut') {
      if (pending?.stage !== 'identify-cut') throw new Error('Start with a command, such as “Log 720 g for Pancetta.”');
      pending = clarifyVoiceCut(pending, intent);
      renderPending();
    } else {
      pending = beginVoiceAction(intent, getCuts());
      renderPending();
    }
  }

  async function send(body, inputSource = '') {
    if (busy || !dialog.open) return;
    setBusy(true);
    const currentGeneration = generation;
    try {
      let text = body.text;
      source.textContent = inputSource;
      if (!text) {
        status.textContent = 'Transcribing your recording…';
        const result = await requestVoice(body);
        if (currentGeneration !== generation) return;
        text = result.transcript;
        source.textContent = `${result.provider || 'Server'} transcription`;
      }
      if (currentGeneration !== generation) return;
      command.value = text || '';
      const answer = command.value.trim().toLowerCase().replace(/[.!?]+$/, '');
      const correction = answer.match(/^(?:actually|make that|change it to)\s+(.+)$/);
      if (confirmPending && pending?.action.type === 'log_weight' && correction) {
        const reply = parseVoiceCommand(correction[1], false, true);
        if (reply?.type === 'supply_weight' && reply.weightG > 0) {
          pending.action.weightG = reply.weightG;
          renderPending();
          return;
        }
      }
      if (confirmPending && /^(yes|yes please|confirm|no|cancel)$/.test(answer)) {
        if (/^(no|cancel)$/.test(answer)) {
          pending = null;
          confirmPending = null;
          options.replaceChildren();
          status.textContent = 'Command canceled.';
          speak(status.textContent);
        } else {
          setBusy(false);
          await confirmPending();
        }
        return;
      }
      if ((pendingWeight || pendingCreate || pending) && /^(no|cancel)$/.test(answer)) {
        pending = null;
        pendingWeight = null;
        pendingCreate = null;
        options.replaceChildren();
        status.textContent = 'Command canceled.';
        speak(status.textContent);
        return;
      }
      let intent = parseVoiceCommand(text, pending?.stage === 'identify-cut', Boolean(pendingWeight || pendingCreate?.cutName));
      if (pendingCreate && intent?.type !== 'create_cut') {
        if (intent?.type === 'supply_weight') intent = { ...pendingCreate, weightG: intent.weightG };
        else if (!pendingCreate.cutName && !intent) intent = { ...pendingCreate, cutName: text.trim() };
        else if (!intent) intent = pendingCreate;
        else pendingCreate = null;
      }
      if (!intent && pending?.stage === 'identify-cut') {
        const index = answer.match(/^(?:option|number)\s+(\d+|one|two|three|four|five)$/);
        const ordinal = answer.match(/^(?:the )?(first|second|third|fourth|fifth)(?: one)?$/);
        const digit = index ? normalizeVoiceName(index[1]) :
          ordinal ? ['first', 'second', 'third', 'fourth', 'fifth'].indexOf(ordinal[1]) + 1 : 0;
        const cut = digit ? pending.candidates[Number(digit) - 1] : null;
        if (cut) intent = { type: 'identify_cut', cutId: cut.id };
      }
      if (pending?.stage === 'identify-cut' && (!intent || (intent.type === 'log_weight' && !/\b(?:log|record|weighs|now|is)\b/i.test(text)))) {
        const byName = { type: 'identify_cut', cutName: text.replace(/^the one (?:called|named)\s+/i, '') };
        intent = byName;
      }
      if (intent?.type === 'log_weight' && !pendingWeight && !/^(?:log|lock|logger|record)\b|\b(?:now|weighs|grams?|kgs?|kilos?|kilograms?|g)\b/i.test(text)) {
        const exactName = getCuts().find(cut => cut.status === 'active' && normalizeVoiceName(cut.name) === normalizeVoiceName(text));
        if (exactName) intent = { type: 'request_weight', cutName: exactName.name };
      }
      if (!intent) {
        status.textContent = 'Understanding your command…';
        const result = await requestVoice({ text });
        if (currentGeneration !== generation) return;
        intent = result.intent;
        source.textContent = [source.textContent, `${result.provider || 'Server'} interpretation`].filter(Boolean).join(' · ');
      }
      if (currentGeneration === generation) applyIntent(intent);
    } catch (error) {
      if (currentGeneration === generation) {
        status.textContent = error.message || 'Voice request failed.';
        if (conversation && !browserConversation) endConversation();
        speak(status.textContent);
      }
    } finally {
      if (currentGeneration === generation) {
        setBusy(false);
        listenAgain();
      }
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!command.value.trim()) return;
    endConversation();
    send({ text: command.value.trim() });
  });

  async function startMicrophone() {
    if (recorder) {
      if (recorder.state === 'recording') recorder.stop();
      return;
    }
    if (busy) return;
    const speechGeneration = generation;
    if (nativeRecognition) {
      if (nativeListening) return;
      nativeListening = true;
      recordButton.textContent = 'Stop listening';
      dialog.dataset.listening = 'true';
      try {
        const { text } = await nativeSpeech.listen();
        if (speechGeneration !== generation || !nativeListening || !dialog.open) return;
        nativeListening = false;
        dialog.removeAttribute('data-listening');
        if (text?.trim()) await send({ text }, 'Android transcription');
        else {
          endConversation();
          status.textContent = 'No speech detected. Tap Start listening to try again.';
        }
      } catch (error) {
        if (speechGeneration !== generation || !nativeListening) return;
        endConversation();
        status.textContent = error.message || 'Android speech recognition is unavailable.';
      }
      return;
    }
    const speech = browserConversation ? createBrowserSpeech({
      onText(text) {
        if (browserSpeech === speech && speechGeneration === generation && dialog.open) send({ text }, 'Browser transcription');
      },
      onError(message) {
        if (browserSpeech !== speech || speechGeneration !== generation) return;
        endConversation();
        status.textContent = message;
      },
      onEnd() {
        if (browserSpeech !== speech) return;
        browserSpeech = null;
        dialog.removeAttribute('data-listening');
        playReply();
        listenAgain();
      },
    }) : null;
    if (speech) {
      try {
        speech.start();
        browserSpeech = speech;
        recordButton.textContent = 'Stop listening';
        dialog.dataset.listening = 'true';
        if (!status.textContent || status.textContent === 'Listening stopped.') status.textContent = 'Listening…';
      } catch {
        endConversation();
        status.textContent = 'Could not start browser speech recognition. You can dictate with your keyboard.';
      }
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder !== 'function' || !window.AudioContext) {
      endConversation();
      status.textContent = 'This browser cannot record audio. You can type a command.';
      return;
    }
    const currentGeneration = generation;
    let stream;
    let audioContext;
    setBusy(true);
    recordButton.textContent = 'Stop listening';
    try {
      audioContext = new AudioContext();
      audioContext.resume().catch(() => {});
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (currentGeneration !== generation) {
        stream.getTracks().forEach(track => track.stop());
        audioContext.close().catch(() => {});
        return;
      }
      const analyser = audioContext.createAnalyser();
      audioContext.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
        .find(type => MediaRecorder.isTypeSupported(type));
      const capture = new MediaRecorder(stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 32000 });
      const chunks = [];
      let monitor;
      let voicedFrames = 0;
      let lastVoice = 0;
      let bytes = 0;
      const started = performance.now();
      capture.addEventListener('dataavailable', event => {
        if (event.data.size) {
          chunks.push(event.data);
          bytes += event.data.size;
          if (bytes >= 800000 && capture.state === 'recording') capture.stop();
        }
      });
      capture.addEventListener('stop', () => {
        stream.getTracks().forEach(track => track.stop());
        clearInterval(monitor);
        audioContext.close().catch(() => {});
        if (currentGeneration !== generation) return;
        recorder = null;
        dialog.removeAttribute('data-listening');
        setBusy(false);
        if (voicedFrames < 2) {
          endConversation();
          status.textContent = 'No speech detected. Tap Start listening to try again.';
          return;
        }
        const type = capture.mimeType || chunks[0]?.type || 'audio/webm';
        const blob = new Blob(chunks, { type });
        if (!blob.size || blob.size > 900000) {
          endConversation();
          status.textContent = blob.size ? 'The recording was too large. Try a shorter command.' : 'The microphone did not capture audio.';
          return;
        }
        const extension = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
        const body = new FormData();
        body.append('audio', blob, `command.${extension}`);
        body.append('transcriptionOnly', 'true');
        send(body);
      });
      capture.start(250);
      recorder = capture;
      dialog.dataset.listening = 'true';
      monitor = setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        const now = performance.now();
        if (Math.sqrt(energy / samples.length) >= 0.015) {
          voicedFrames += 1;
          lastVoice = now;
        }
        if (capture.state === 'recording' &&
            (now - started >= maxRecordingMs || (voicedFrames >= 2 && now - lastVoice >= endOfSpeechMs))) {
          capture.stop();
        }
      }, 100);
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      audioContext?.close().catch(() => {});
      if (currentGeneration === generation) {
        endConversation();
        status.textContent = 'Could not access the microphone. Check the app’s microphone permission.';
      }
    } finally {
      if (currentGeneration === generation) setBusy(false);
    }
  }

  recordButton.addEventListener('click', () => {
    if (conversation) {
      generation += 1;
      endConversation();
      setBusy(false);
      status.textContent = 'Listening stopped.';
    } else {
      conversation = true;
      startMicrophone();
    }
  });

  document.getElementById('btn-voice').addEventListener('click', () => {
    status.textContent = '';
    source.textContent = '';
    dialog.showModal();
    if (browserConversation || nativeRecognition) {
      conversation = true;
      startMicrophone();
    }
  });
  dialog.addEventListener('close', () => {
    generation += 1;
    endConversation();
    pending = null;
    pendingWeight = null;
    pendingCreate = null;
    confirmPending = null;
    command.value = '';
    status.textContent = '';
    options.replaceChildren();
    setBusy(false);
  });
  return dialog;
}
