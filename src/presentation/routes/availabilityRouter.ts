import {Router} from 'express';
import passport from 'passport';

const router = Router();

router.get( '/', passport.authenticate('jwt', {session: false}));
router.post('/', passport.authenticate('jwt', {session: false}));
router.put('/:id', passport.authenticate('jwt', {session: false}));
router.delete('/:id', passport.authenticate('jwt', {session: false}));

export default router;