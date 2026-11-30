import { Router } from 'express';
import authRouter from './auth.js';
import tasksRouter from './tasks.js';
import schedulesRouter from './schedules.js';
import profileRouter from './profile.js';
import friendsRouter from './friends.js';
import chatRouter from './chat.js';
import { authRequired } from '../middleware/auth.js';

const router = Router();

router.get('/', (req, res) => {
    res.json({
        name: 'Rencala API',
        version: '1.2.0',
        authentication: 'GitHub OAuth',
        resources: {
            auth: '/api/v1/auth',
            profile: '/api/v1/profile',
            friends: '/api/v1/friends',
            chat: '/api/v1/chat',
            tasks: '/api/v1/tasks',
            schedules: '/api/v1/schedules',
        },
    });
});

router.use('/auth', authRouter);

// Every personal resource below this line requires a valid Bearer token.
router.use(authRequired);
router.use('/profile', profileRouter);
router.use('/friends', friendsRouter);
router.use('/chat', chatRouter);
router.use('/tasks', tasksRouter);
router.use('/schedules', schedulesRouter);

export default router;
