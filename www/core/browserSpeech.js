export function createBrowserSpeech({ onText, onError, onEnd }) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) return null;

  const recognition = new SpeechRecognition();
  recognition.lang = document.documentElement.lang || 'en-US';
  recognition.interimResults = false;
  let retrySilence = true;
  let restart = false;
  let stopped = false;
  recognition.onresult = event => {
    const text = event.results[event.resultIndex]?.[0]?.transcript.trim();
    if (text) onText(text);
  };
  recognition.onerror = event => {
    if (event.error === 'aborted') return;
    if (event.error === 'no-speech' && retrySilence && !stopped) {
      retrySilence = false;
      restart = true;
      return;
    }
    const messages = {
      'not-allowed': 'Allow microphone access in your browser, or dictate with your keyboard.',
      'service-not-allowed': 'This browser blocked speech recognition. Try opening the page directly in Chrome.',
      'audio-capture': 'The browser could not access a microphone. Check your Windows microphone input.',
      network: 'The browser could not reach its speech service. Try opening the page directly in Chrome.',
      'no-speech': 'No speech detected after two attempts. Check your microphone or type the command.',
    };
    onError(messages[event.error] || `Speech recognition failed (${event.error}). You can type the command.`);
  };
  recognition.onend = () => {
    if (restart && !stopped) {
      restart = false;
      try {
        recognition.start();
        return;
      } catch {
        onError('Could not restart speech recognition. Try again or type the command.');
      }
    }
    onEnd();
  };
  return {
    start: () => recognition.start(),
    stop() {
      stopped = true;
      recognition.stop();
    },
    abort() {
      stopped = true;
      recognition.abort();
    },
  };
}
