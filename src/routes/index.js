import { Router } from 'express';
import tasksRouter from './tasks.js';
import schedulesRouter from './schedules.js';

const router = Router();

router.get('/', (req, res) => {
    res.json({
        name: 'Rencala API',
        version: '1.0.0',
        resources: {
            tasks: '/api/v1/tasks',
            schedules: '/api/v1/schedules',
        },
    });
});

router.use('/tasks', tasksRouter);
router.use('/schedules', schedulesRouter);

export default router;
