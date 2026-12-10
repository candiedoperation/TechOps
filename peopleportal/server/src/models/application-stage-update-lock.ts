import { Application, ApplicationStage } from "./Application";

export async function acquireApplicationStageUpdateLock(
    applicationId: string,
    teamPk: string,
    expectedStage: ApplicationStage,
    operationId: string,
    targetStage: ApplicationStage,
): Promise<boolean> {
    const result = await Application.updateOne(
        {
            _id: applicationId,
            teamPk,
            stage: expectedStage,
            "stageUpdateLock.operationId": { $exists: false },
        },
        {
            $set: {
                stageUpdateLock: {
                    operationId,
                    targetStage,
                    lockedAt: new Date(),
                },
            },
        },
    ).exec();

    return result.modifiedCount === 1;
}

export async function releaseApplicationStageUpdateLock(
    operationId: string,
    applicationId?: string,
): Promise<void> {
    await Application.updateMany(
        {
            "stageUpdateLock.operationId": operationId,
            ...(applicationId ? { _id: applicationId } : {}),
        },
        { $unset: { stageUpdateLock: 1 } },
    ).exec();
}
