import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const commandSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    type: {
      type: 'string',
      enum: ['log_weight', 'move_cut', 'identify_cut', 'next_due', 'unsupported'],
    },
    cutName: { type: ['string', 'null'] },
    weightG: { type: ['number', 'null'] },
    startingWeightG: { type: ['number', 'null'] },
    zone: { type: ['string', 'null'], enum: ['fridge', 'curing', 'fermentation', null] },
    date: { type: ['string', 'null'] },
  },
  required: ['type', 'cutName', 'weightG', 'startingWeightG', 'zone', 'date'],
};

const instructions = [
  'Extract a Curing Chamber command from the user utterance. Do not invent missing fields.',
  'For weight logs put the new weight in weightG, and the original weight in startingWeightG.',
  'Convert kilograms to grams. For a descriptive reply such as the one that started at 850, use identify_cut.',
  'For moving a cut, extract the destination zone. For what is due next, use next_due.',
  'Use a YYYY-MM-DD date only when the user gives an unambiguous date. Otherwise leave date null.',
  'This is a draft. Do not claim that anything has been saved or that a cut is safe to eat.',
].join(' ');

const curingVocabulary = 'This is a charcuterie curing app. Typical cut names are Coppa (often heard as Copa), Pancetta, Salami Milano (also Salame Milano or Milano Salami), Finocchiona, Guanciale, Bresaola, Soppressata, Fuet, and Tenderloin. Use these spellings when clearly spoken as cut names. Preserve spoken numbers and qualifiers. Do not invent a cut name or replace an unrelated name.';

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers: cors });
}

async function readVoiceBody(request: Request) {
  const maxBytes = 1_000_000;
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > maxBytes || !request.body) return null;

  const reader = request.body.getReader();
  const chunks: BlobPart[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(new Uint8Array(value));
    }
  } finally {
    reader.releaseLock();
  }
  const contentType = request.headers.get('Content-Type');
  return new Response(new Blob(chunks), {
    headers: contentType ? { 'Content-Type': contentType } : undefined,
  });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);

  const authorization = request.headers.get('Authorization') || '';
  const sessionToken = authorization.match(/^Bearer (.+)$/i)?.[1];
  if (!sessionToken) return reply({ error: 'Sign in to use the voice assistant.' }, 401);

  const geminiKey = Deno.env.get('GEMINI_API_KEY');
  const key = Deno.env.get('OPENAI_API_KEY');
  const model = Deno.env.get('OPENAI_VOICE_MODEL');
  if (!geminiKey && (!key || !model)) return reply({ error: 'Voice is not enabled for this deployment.' }, 503);

  const publicKey = Deno.env.get('SUPABASE_ANON_KEY') ||
    JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}').default;
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, publicKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const { data: user, error: authError } = await supabase.auth.getUser(sessionToken);
  if (authError || !user.user) return reply({ error: 'Sign in to use the voice assistant.' }, 401);

  let transcript = '';
  let recording: File | null = null;
  let transcriptionOnly = false;
  try {
    const body = await readVoiceBody(request);
    if (!body) return reply({ error: 'Send a short command or recording under 1 MB.' }, 413);
    if (request.headers.get('Content-Type')?.startsWith('multipart/form-data')) {
      const form = await body.formData();
      const audio = form.get('audio');
      if (!audio || typeof audio === 'string') return reply({ error: 'The recording did not reach the server.' }, 400);
      if (!audio.size) return reply({ error: 'The recording was empty.' }, 400);
      if (audio.size > 900_000) return reply({ error: 'The recording exceeds 900 KB.' }, 413);
      recording = audio;
      transcriptionOnly = form.get('transcriptionOnly') === 'true';
    } else {
      const command = await body.json();
      transcript = typeof command?.text === 'string' ? command.text.trim() : '';
      if (!transcript || transcript.length > 500) return reply({ error: 'Enter a short command.' }, 400);
    }
  } catch {
    return reply({ error: 'Could not read the voice request.' }, 400);
  }

  const { data: allowed, error: limitError } = await supabase.rpc('reserve_voice_request');
  if (limitError) return reply({ error: 'Voice quota is unavailable.' }, 503);
  if (!allowed) return reply({ error: 'Daily voice request limit reached.' }, 429);

  try {
    if (geminiKey) {
      const geminiModel = Deno.env.get('GEMINI_VOICE_MODEL') || 'gemini-3.1-flash-lite';
      const parts: { text?: string; inlineData?: { mimeType: string; data: string } }[] = [];
      if (recording) {
        const mimeType = recording.type.split(';')[0];
        if (!['audio/webm', 'audio/ogg', 'audio/wav', 'audio/mp4', 'audio/mpeg'].includes(mimeType)) {
          return reply({ error: 'This recording format is unsupported. Try browser dictation.' }, 415);
        }
        const bytes = new Uint8Array(await recording.arrayBuffer());
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 8192) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
        }
        parts.push({ inlineData: { mimeType, data: btoa(binary) } });
      } else {
        parts.push({ text: transcript });
      }
      const schema = recording
        ? {
          type: 'object',
          properties: {
            transcript: { type: 'string' },
            ...(!transcriptionOnly ? { intent: commandSchema } : {}),
          },
          required: transcriptionOnly ? ['transcript'] : ['transcript', 'intent'],
        }
        : commandSchema;
      const instruction = recording
        ? transcriptionOnly
          ? `Transcribe the audio. Return an empty transcript if there is no intelligible speech. ${curingVocabulary}`
          : `Transcribe the audio and interpret it. ${curingVocabulary} ${instructions}`
        : `${instructions} ${curingVocabulary}`;
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`,
        {
          method: 'POST',
          headers: { 'x-goog-api-key': geminiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: instruction }] },
            contents: [{ parts }],
            generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema },
          }),
          signal: AbortSignal.timeout(20000),
        },
      );
      if (response.status === 429) return reply({ error: 'Gemini quota reached. Try browser dictation or a simple typed command.' }, 429);
      if (!response.ok) return reply({ error: 'Gemini could not process the request.' }, 502);
      const result = await response.json();
      const output = result.candidates?.[0]?.content?.parts
        ?.filter((part: { thought?: boolean }) => !part.thought)
        .map((part: { text?: string }) => part.text || '').join('');
      if (!output) return reply({ error: 'Try a shorter, clearer command.' }, 422);
      const parsed = JSON.parse(output);
      if (!recording) return reply({ transcript, intent: parsed, provider: 'Gemini' });
      transcript = typeof parsed.transcript === 'string' ? parsed.transcript.trim() : '';
      if (!transcript || transcript.length > 500) return reply({ error: 'Try a shorter, clearer command.' }, 422);
      return reply(transcriptionOnly ? { transcript, provider: 'Gemini' } : { transcript, intent: parsed.intent, provider: 'Gemini' });
    }

    if (recording) {
      const form = new FormData();
      form.set('file', recording);
      form.set('model', 'gpt-transcribe');
      form.set('prompt', curingVocabulary);
      const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}` },
        body: form,
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) return reply({ error: 'Could not transcribe the recording.' }, 502);
      const result = await response.json();
      transcript = typeof result.text === 'string' ? result.text.trim() : '';
      if (!transcript || transcript.length > 500) return reply({ error: 'Try a shorter, clearer command.' }, 422);
      if (transcriptionOnly) return reply({ transcript, provider: 'OpenAI' });
    }

    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        store: false,
        instructions: `${instructions} ${curingVocabulary}`,
        input: transcript,
        max_output_tokens: 300,
        text: { format: { type: 'json_schema', name: 'voice_command', strict: true, schema: commandSchema } },
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) return reply({ error: 'Could not interpret the command.' }, 502);
    const result: { output?: { content?: { type: string; text?: string }[] }[] } = await response.json();
    const output = result.output?.flatMap(item => item.content || [])
      .find(part => part.type === 'output_text');
    if (!output?.text) return reply({ error: 'Could not interpret the command.' }, 422);
    return reply({ transcript, intent: JSON.parse(output.text), provider: 'OpenAI' });
  } catch {
    return reply({ error: 'Voice service unavailable. Please try again.' }, 502);
  }
});
