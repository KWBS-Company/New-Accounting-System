import { ClassSerializerInterceptor, Module } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { VoiceService } from './voice.service';

const speak = jest.fn();

@Module({
    controllers: [ChatController],
    providers: [
        { provide: ChatService, useValue: {} },
        { provide: VoiceService, useValue: { speak } },
    ],
})
class TestModule {}

describe('POST /ai-chat/voice/speak', () => {
    let url: string;
    let close: () => Promise<void>;

    beforeAll(async () => {
        const app = await NestFactory.create(TestModule, { logger: false });
        app.useGlobalInterceptors(
            new ClassSerializerInterceptor(app.get(Reflector)),
        );
        await app.listen(0, '127.0.0.1');
        url = `${await app.getUrl()}/ai-chat/voice/speak`;
        close = () => app.close();
    });
    afterAll(() => close());

    const post = (body: object) =>
        fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });

    it('returns the audio, repeatedly', async () => {
        const wav = Buffer.alloc(300_000, 1); // about 7 s of speech
        speak.mockResolvedValue(wav);
        for (let i = 0; i < 3; i++) {
            const res = await post({ text: 'Hello' });
            expect(res.status).toBe(200);
            expect(res.headers.get('content-type')).toBe('audio/wav');
            expect((await res.arrayBuffer()).byteLength).toBe(wav.length);
        }
    });

    it('returns 204 when the language has no voice', async () => {
        speak.mockResolvedValue(null);
        expect((await post({ text: 'नमस्ते' })).status).toBe(204);
    });

    it('returns 400 without text and 502 when the engine is down', async () => {
        expect((await post({})).status).toBe(400);
        speak.mockRejectedValue(new Error('down'));
        expect((await post({ text: 'Hello' })).status).toBe(502);
    });

    // Returning the Express response makes the global ClassSerializerInterceptor
    // serialize a live socket, which crashes the whole process (not visible in Jest).
    it('never returns the response object', async () => {
        const res = {
            status: () => res,
            json: () => res,
            end: () => res,
            send: () => res,
            setHeader: () => res,
        };
        const controller = new ChatController({} as never, { speak } as never);
        const call = (text: string) =>
            controller.speak({ text }, res as never) as Promise<unknown>;
        speak.mockResolvedValueOnce(Buffer.from('a'));
        expect(await call('Hello')).toBeUndefined();
        speak.mockResolvedValueOnce(null);
        expect(await call('Hello')).toBeUndefined();
        speak.mockRejectedValueOnce(new Error('down'));
        expect(await call('Hello')).toBeUndefined();
        expect(await call('')).toBeUndefined();
    });
});
