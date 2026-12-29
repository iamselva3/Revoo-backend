"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.identifyEvidenceActor = identifyEvidenceActor;
const express_1 = require("express");
const types_js_1 = require("../../shared/types.js");
const DeviceImage_js_1 = require("../../infrastructure/database/models/DeviceImage.js");
const StorageService_js_1 = require("../../infrastructure/storage/StorageService.js");
const tokenService_js_1 = require("../../infrastructure/security/tokenService.js");
const auth_middleware_js_1 = require("../middlewares/auth.middleware.js");
// Guest uploads support guest booking. Guest sessions never grant file read access.
function identifyEvidenceActor(req, res, next) {
    const header = req.get('Authorization');
    if (!header)
        return next();
    try {
        const token = header.replace(/^Bearer /, '');
        const { type } = tokenService_js_1.TokenService.verifyAccessToken(token);
        if (type === 'CUSTOMER')
            return (0, auth_middleware_js_1.authenticateCustomer)(req, res, next);
        if (type === 'PARTNER')
            return (0, auth_middleware_js_1.authenticatePartner)(req, res, next);
        if (type === 'ADMIN')
            return (0, auth_middleware_js_1.authenticateAdmin)(req, res, next);
    }
    catch {
        return next(new types_js_1.AppError('Invalid or expired session.', 401));
    }
    return next(new types_js_1.AppError('Invalid session type.', 403));
}
const router = (0, express_1.Router)();
router.get(['/:folder/:name', '/legacy/:folder/:name'], identifyEvidenceActor, async (req, res, next) => {
    try {
        const { folder, name } = req.params;
        const legacy = req.path.startsWith('/legacy/');
        if (!req.admin && !req.user && !req.partner)
            throw new types_js_1.AppError('Sign in to view evidence.', 401);
        if (!['requests', 'payments'].includes(folder) || !/^[a-z0-9_-]{1,120}\.(jpg|jpeg|png|gif|webp|avif)$/i.test(name)) {
            throw new types_js_1.AppError('Photo not found.', 404);
        }
        const allowedRoles = folder === 'payments' ? [types_js_1.AdminRole.ADMIN, types_js_1.AdminRole.SUPER_ADMIN] : Object.values(types_js_1.AdminRole);
        if (!req.admin || !allowedRoles.includes(req.admin.role)) {
            const actor = req.user || req.partner;
            if (legacy || folder !== 'requests' || !actor || !await DeviceImage_js_1.DeviceImageModel.exists({
                imageUrl: `/api/v1/evidence/requests/${name}`,
                uploadedByRole: req.partner ? 'INSPECTOR' : 'CUSTOMER',
                uploadedById: actor.id,
            }))
                throw new types_js_1.AppError('Photo not found.', 404);
        }
        const data = await StorageService_js_1.StorageService.readEvidence(folder, name, legacy);
        res.set({ 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox",
            'X-Content-Type-Options': 'nosniff' }).type(name.split('.').pop()).send(data);
    }
    catch (error) {
        next(error.code === 'ENOENT' || error.name === 'NoSuchKey' ? new types_js_1.AppError('Photo not found.', 404) : error);
    }
});
exports.default = router;
//# sourceMappingURL=evidence.routes.js.map