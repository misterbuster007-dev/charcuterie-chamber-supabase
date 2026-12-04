import { supabase } from './supabaseClient.js';
import { beginVoiceAction, clarifyVoiceCut } from './voiceActions.js?v=spoken-cut-names';
import { computeFridgeScheduleInfo } from './curingMath.js';
import { parseVoiceCommand } from './voiceCommands.js?v=android-voice';
import { createBrowserSpeech } from './browserSpeech.js';

const zones = { fridge: 'EQ Fridge', curing: 'Curing', fermentation: 'Fermentation' };
const maxRecordingMs = 15000;

export function bindVoiceAssistant({ getCuts, logWeight, moveCut }) {
  const dialog = document.getElementById('voice-assistant');
  const form = document.getElementById('voice-command-form');
  const command = document.getElementById('voice-command');
  const recordButton = document.getElementById('btn-voice-record');
  const sendButton = document.getElementById('btn-voice-send');
  const status = document.getElementById('voice-status');
  const options = document.getElementById('voice-options');
  let pending = null;
  let pendingWeight = null;
  let confirmPending = null;
  let recorder = null;
  let browserSpeech = null;
  const nativeApp = window.Capacitor?.isNativePlatform?.() === true;
  const browserConversation = !nativeApp && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  let conversation = false;
  let spokenReply = null;
  let replyStarted = false;
  let recordingTimer = null;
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
    const starting = Number(cut.start_weight_g);
    return [cut.name, starting > 0 ? `${starting} g start` : '', zones[cut.zone], cut.start_date]
      .filter(Boolean).join(' · ');
  }

  function speak(text) {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const reply = new SpeechSynthesisUtterance(text);
    spokenReply = reply;
    replyStarted = false;
    reply.onend = reply.onerror = () => {
      if (spokenReply !== reply) return;
      spokenReply = null;
      listenAgain();
    };
    playReply();
  }

  function playReply() {
    if (!spokenReply || replyStarted || browserSpeech) return;
    replyStarted = true;
    window.speechSynthesis.speak(spokenReply);
  }

  function listenAgain() {
    if (conversation && dialog.open && !busy && !spokenReply && !browserSpeech) startMicrophone();
  }

  function endConversation() {
    conversation = false;
    const speech = browserSpeech;
    browserSpeech = null;
    speech?.abort();
    spokenReply = null;
    window.speechSynthesis?.cancel();
    recordButton.textContent = browserConversation ? 'Start listening' : 'Record';
  }

  function renderPending() {
    confirmPending = null;
    options.replaceChildren();
    const { action, candidates, stage, cutId } = pending;
    const summary = action.type === 'log_weight'
      ? `Log ${action.weightG} g${action.date ? ` on ${action.date}` : ''}`
      : `Move to ${zones[action.zone]}`;
    if (stage === 'identify-cut') {
      status.textContent = candidates.length
        ? `${summary}. Which cut?` : `${summary}. No matching cut. Try another name or starting weight.`;
      for (const cut of candidates) {
        option(describeCut(cut), () => {
          pending = clarifyVoiceCut(pending, { cutId: cut.id });
          renderPending();
        });
      }
      speak(status.textContent);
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

  function showNextDue() {
    const due = getCuts().filter(cut => cut.status === 'active' && cut.zone === 'fridge')
      .map(cut => ({ cut, ...computeFridgeScheduleInfo(cut) }))
      .filter(item => item.daysRemaining !== null)
      .sort((a, b) => a.daysRemaining - b.daysRemaining)
      .slice(0, 3);
    status.textContent = due.length
      ? due.map(({ cut, countdownLabel }) => `${cut.name} · ${countdownLabel}`).join('\n')
      : 'No fridge cuts have a target date.';
    speak(status.textContent);
  }

  async function requestVoice(body) {
    const { data, error } = await supabase.functions.invoke('voice-intent', { body });
    if (!error) return data;
    const detail = await error.context?.json?.().catch(() => null);
    throw new Error(detail?.error || 'The voice service could not be reached.');
  }

  function applyIntent(intent) {
    if (intent.type === 'request_weight') {
      pending = null;
      confirmPending = null;
      pendingWeight = intent;
      options.replaceChildren();
      status.textContent = `What is the new weight for ${intent.cutName}, starting weight ${intent.startingWeightG} grams?`;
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
      showNextDue();
    } else if (intent.type === 'identify_cut') {
      if (pending?.stage !== 'identify-cut') throw new Error('Start with a command, such as “Log 720 g for Pancetta.”');
      pending = clarifyVoiceCut(pending, intent);
      renderPending();
      if (pending.noMatch) {
        status.textContent = 'That description did not match. Try again or choose a cut below.';
        speak(status.textContent);
      }
    } else {
      pending = beginVoiceAction(intent, getCuts());
      renderPending();
    }
  }

  async function send(body) {
    if (busy || !dialog.open) return;
    setBusy(true);
    const currentGeneration = generation;
    try {
      let text = body.text;
      if (!text) {
        status.textContent = 'Transcribing your recording…';
        text = (await requestVoice(body)).transcript;
      }
      if (currentGeneration !== generation) return;
      command.value = text || '';
      const answer = command.value.trim().toLowerCase().replace(/[.!?]+$/, '');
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
      if (pendingWeight && /^(no|cancel)$/.test(answer)) {
        pendingWeight = null;
        status.textContent = 'Command canceled.';
        speak(status.textContent);
        return;
      }
      let intent = parseVoiceCommand(text, pending?.stage === 'identify-cut', Boolean(pendingWeight));
      if (!intent) {
        status.textContent = 'Understanding your command…';
        intent = (await requestVoice({ text })).intent;
      }
      if (currentGeneration === generation) applyIntent(intent);
    } catch (error) {
      if (currentGeneration === generation) {
        status.textContent = error.message || 'Voice request failed.';
        if (conversation) speak(status.textContent);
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
    const speech = browserSpeech;
    browserSpeech = null;
    speech?.abort();
    send({ text: command.value.trim() });
  });

  async function startMicrophone() {
    if (recorder) {
      if (recorder.state === 'recording') recorder.stop();
      return;
    }
    if (busy) return;
    const speechGeneration = generation;
    const speech = browserConversation ? createBrowserSpeech({
      onText(text) {
        if (browserSpeech === speech && speechGeneration === generation && dialog.open) send({ text });
      },
      onError(message) {
        if (browserSpeech !== speech || speechGeneration !== generation) return;
        endConversation();
        status.textContent = message;
      },
      onEnd() {
        if (browserSpeech !== speech) return;
        browserSpeech = null;
        playReply();
        listenAgain();
      },
    }) : null;
    if (speech) {
      try {
        speech.start();
        browserSpeech = speech;
        recordButton.textContent = 'Stop listening';
        if (!status.textContent || status.textContent === 'Listening stopped.') status.textContent = 'Listening…';
      } catch {
        endConversation();
        status.textContent = 'Could not start browser speech recognition. You can dictate with your keyboard.';
      }
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder !== 'function') {
      status.textContent = 'This browser cannot record audio. You can type a command.';
      return;
    }
    const currentGeneration = generation;
    let stream;
    setBusy(true);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (currentGeneration !== generation) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const capture = new MediaRecorder(stream);
      const chunks = [];
      let timeout;
      capture.addEventListener('dataavailable', event => {
        if (event.data.size) chunks.push(event.data);
      });
      capture.addEventListener('stop', () => {
        stream.getTracks().forEach(track => track.stop());
        clearTimeout(timeout);
        if (currentGeneration !== generation) return;
        recorder = null;
        recordButton.textContent = 'Record';
        setBusy(false);
        const type = capture.mimeType || chunks[0]?.type || 'audio/webm';
        const blob = new Blob(chunks, { type });
        if (!blob.size) {
          status.textContent = 'No audio was recorded. Try again or type a command.';
          return;
        }
        const extension = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
        const body = new FormData();
        body.append('audio', blob, `command.${extension}`);
        body.append('transcriptionOnly', 'true');
        send(body);
      });
      capture.start();
      recorder = capture;
      recordButton.textContent = 'Stop recording';
      status.textContent = 'Listening…';
      timeout = setTimeout(() => {
        if (capture.state === 'recording') capture.stop();
      }, maxRecordingMs);
      recordingTimer = timeout;
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      if (currentGeneration === generation) status.textContent = 'Could not access the microphone. You can type a command.';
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
    } else if (browserConversation) {
      conversation = true;
      startMicrophone();
    } else {
      startMicrophone();
    }
  });

  document.getElementById('btn-voice').addEventListener('click', () => {
    status.textContent = '';
    dialog.showModal();
    if (browserConversation) {
      conversation = true;
      startMicrophone();
    }
  });
  dialog.addEventListener('close', () => {
    generation += 1;
    endConversation();
    clearTimeout(recordingTimer);
    if (recorder?.state === 'recording') recorder.stop();
    recorder = null;
    pending = null;
    pendingWeight = null;
    confirmPending = null;
    command.value = '';
    status.textContent = '';
    options.replaceChildren();
    setBusy(false);
  });
  return dialog;
}
