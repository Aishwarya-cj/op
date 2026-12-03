import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { expireTrackedSession } from '../tracking/sessionTracking';
import { syncNow } from './syncService';

const TASK_NAME = 'sharp-usage-background-sync';
if (!TaskManager.isTaskDefined(TASK_NAME)) {
  TaskManager.defineTask(TASK_NAME, async ({ error }) => {
    if (error) return BackgroundTask.BackgroundTaskResult.Failed;
    try {
      await expireTrackedSession();
      const result = await syncNow('background');
      console.log('Background daily sync check:', result.result, result.message);
      return ['retry_pending', 'blocked'].includes(result.result)
        ? BackgroundTask.BackgroundTaskResult.Failed
        : BackgroundTask.BackgroundTaskResult.Success;
    } catch (syncError) {
      console.error('Background daily sync failed:', syncError.message);
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

export async function registerBackgroundSync() {
  if (await BackgroundTask.getStatusAsync() !== BackgroundTask.BackgroundTaskStatus.Available) {
    throw new Error('Background tasks are unavailable on this device.');
  }
  if (!await TaskManager.isTaskRegisteredAsync(TASK_NAME)) {
    // Frequent eligibility CHECKS allow failed uploads to be retried. The
    // local 24-hour gate ensures these do not become 15-minute API uploads.
    await BackgroundTask.registerTaskAsync(TASK_NAME, { minimumInterval: 15 });
  }
}
