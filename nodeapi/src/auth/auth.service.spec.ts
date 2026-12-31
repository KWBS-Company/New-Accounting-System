import { getRounds, hashSync, compareSync } from 'bcrypt';
import { CommonService } from 'src/common/utils/common';
import { AuthService } from './auth.service';

const config = { getOrThrow: () => 'test-value' };
const common = new CommonService(config as never);

function setup(storedHash: string) {
    const update = jest.fn().mockResolvedValue(undefined);
    const users = {
        findByEmail: jest.fn().mockResolvedValue({
            id: 'u1',
            email: 'a@example.com',
            isActive: true,
            isEmailVerified: true,
            userRoles: [{ roleType: 'customer_admin' }],
            password: storedHash,
        }),
        update,
    };
    const service: AuthService = Object.assign(
        Object.create(AuthService.prototype) as AuthService,
        {
            usersService: users,
            jwtService: { sign: () => 'token' },
            commonService: common,
        },
    );
    return { service, update };
}

const savedPassword = (update: jest.Mock) =>
    (update.mock.calls[0] as [string, { password?: string }])[1].password;

describe('password hashing cost', () => {
    it('always hashes with cost 12', async () => {
        expect(getRounds(await common.hash('Secret@123'))).toBe(12);
    });

    it('re-hashes a password stored with another cost on login', async () => {
        const { service, update } = setup(hashSync('Secret@123', 5));
        await service.login({ email: 'a@example.com', password: 'Secret@123' });
        const saved = savedPassword(update)!;
        expect(getRounds(saved)).toBe(12);
        expect(compareSync('Secret@123', saved)).toBe(true);
    });

    it('leaves a cost 12 password alone', async () => {
        const { service, update } = setup(hashSync('Secret@123', 12));
        await service.login({ email: 'a@example.com', password: 'Secret@123' });
        expect(savedPassword(update)).toBeUndefined();
    });

    it('does not touch the stored password when the login is wrong', async () => {
        const { service, update } = setup(hashSync('Secret@123', 5));
        await expect(
            service.login({ email: 'a@example.com', password: 'nope' }),
        ).rejects.toThrow('Invalid credentials');
        expect(update).not.toHaveBeenCalled();
    });
});
