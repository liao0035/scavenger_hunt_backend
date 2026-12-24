const TokenService = require("../services/token");

/**
 * Identifies the user when a valid token is sent, and lets guests through.
 * Used by public routes that still need to know who is looking.
 */
const optionalAuth = (req, _res, next) => {
  const rawToken = req.headers.authorization;

  if (rawToken) {
    try {
      req.user = TokenService.verify(rawToken.replace("Bearer ", ""));
    } catch {
      // an invalid or expired token is treated like no token at all
    }
  }

  next();
};

module.exports = optionalAuth;
