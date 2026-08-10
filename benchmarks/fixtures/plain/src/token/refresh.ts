import { generateToken, verifyToken } from './token.js';

export function rotateRefreshToken(oldToken: string) {
  verifyToken(oldToken);
  return generateToken('rotated');
}
