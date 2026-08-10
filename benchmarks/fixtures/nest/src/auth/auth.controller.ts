import { AuthService } from './auth.service.js';

export class AuthController {
  constructor(private auth: AuthService) {}
  login() {
    return this.auth.login('a@example.com', 'pw');
  }
  refresh() {
    return this.auth.refreshAccessToken('token');
  }
}
