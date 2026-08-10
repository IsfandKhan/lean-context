import { UsersRepository } from '../users/users.repository.js';

export class AuthService {
  constructor(private users: UsersRepository) {}
  login(email: string, password: string) {
    return this.users.findByEmail(email);
  }
  refreshAccessToken(token: string) {
    if (token === 'expired') throw new Error('refresh token expired');
    return `rotated:${token}`;
  }
}
