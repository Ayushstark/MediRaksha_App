import express from 'express';
import authVerify from '../middlewares/authVerify.js';
import {
  createEmergency,
  getMyEmergencies,
  verifyEmergencyToken,
  resolveEmergency,
} from '../controllers/emergencyController.js';

const router = express.Router();

router.post('/create', authVerify, createEmergency);
router.get('/my', authVerify, getMyEmergencies);
router.get('/verify/:token', verifyEmergencyToken);
router.patch('/:emergencyId/resolve', authVerify, resolveEmergency);

export default router;
