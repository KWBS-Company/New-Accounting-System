import { ChatVoiceGateway } from './chat.gateway';

type Turn = { signal: AbortSignal; finish: () => void };

function setup() {
    const turns: Turn[] = [];
    const transcripts: string[] = [];
    const chat = {
        chatVoice: (_u: unknown, _r: unknown, signal: AbortSignal) =>
            new Promise<void>((resolve) =>
                turns.push({ signal, finish: resolve }),
            ),
    };
    const voice = {
        transcribe: () =>
            Promise.resolve({ text: transcripts.shift() ?? '', language: 'en' }),
    };
    const gateway = new ChatVoiceGateway(
        {} as never,
        {} as never,
        {} as never,
        chat as never,
        voice as never,
    );
    const client = {
        id: 'c1',
        connected: true,
        data: { user: { id: 'u1' } },
        emit: jest.fn(),
    };
    const say = async (text: string) => {
        transcripts.push(text);
        void gateway.onAudio(client as never, {
            audio: new ArrayBuffer(8),
            mimeType: 'audio/x-pcm-f32',
        });
        await new Promise((r) => setTimeout(r, 5));
    };
    const events = () =>
        client.emit.mock.calls.map((c: unknown[]) => c[0] as string);
    return { turns, client, gateway, say, events };
}

describe('ChatVoiceGateway', () => {
    it('keeps the running reply when the new audio has no speech', async () => {
        const { turns, say, events } = setup();
        await say('show invoices');
        await say('');
        expect(turns).toHaveLength(1);
        expect(turns[0].signal.aborted).toBe(false);
        expect(events()).toEqual(['voice:transcript', 'voice:ignored']);
    });

    it('replaces the running reply when the user really speaks', async () => {
        const { turns, say } = setup();
        await say('show invoices');
        await say('stop, show sales');
        expect(turns.map((t) => t.signal.aborted)).toEqual([true, false]);
    });

    it('does not start a reply if the client left during transcription', async () => {
        const { turns, client, say } = setup();
        client.connected = false;
        await say('hello');
        expect(turns).toHaveLength(0);
    });
});
