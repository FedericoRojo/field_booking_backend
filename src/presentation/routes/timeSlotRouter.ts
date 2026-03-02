import { Router } from 'express';
import passport from 'passport';
import {
    listTimeSlotsByFieldType,
    listTimeSlotsByID,
    listTimeSlotsByFieldAndRange
} from '../controllers/timeSlotController';

const router = Router();

router.get('/query', passport.authenticate('jwt', { session: false }), listTimeSlotsByFieldAndRange);
router.get('/field-type/:fieldTypeID', passport.authenticate('jwt', { session: false }), listTimeSlotsByFieldType);
router.get('/:id', passport.authenticate('jwt', { session: false }), listTimeSlotsByID);

export default router;