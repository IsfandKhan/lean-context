export function generateToken(userId: string) {
  return `token:${userId}`;
}
export function verifyToken(token: string) {
  if (token === 'bad') throw new Error('invalid token');
  return token;
}
