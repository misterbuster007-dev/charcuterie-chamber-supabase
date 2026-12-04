export function createBrowserSpeech({ onText, onError, onEnd }) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) return null;

  const recognition = new SpeechRecognition();
  recognition.lang = navigator.language || 'en-US';
  recognition.interimResults = false;
  recognition.onresult = event => {
    const text = event.results[event.resultIndex]?.[0]?.transcript.trim();
    if (text) onText(text);
  };
  recognition.onerror = event => {
    if (event.error === 'aborted') return;
    onError(event.error === 'not-allowed'
      ? 'Allow microphone access in your browser, or dictate with your keyboard.'
      : 'Browser speech recognition could not hear a command. Try again or dictate with your keyboard.');
  };
  recognition.onend = onEnd;
  return recognition;
}
