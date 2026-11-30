import { Router } from 'express';
import authRouter from './auth.js';
import tasksRouter from './tasks.js';
import schedulesRouter from './schedules.js';
import { authRequired } from '../middleware/auth.js';

const router = Router();

router.get('/', (req, res) => {
    res.json({
        name: 'Rencala API',
        version: '1.1.0',
        resources: {
            auth: '/api/v1/auth',
            tasks: '/api/v1/tasks',
            schedules: '/api/v1/schedules',
        },
    });
});

router.use('/auth', authRouter);

// All personal resources require a valid bearer token.
router.use(authRequired);
router.use('/tasks', tasksRouter);
router.use('/schedules', schedulesRouter);

export default router;
