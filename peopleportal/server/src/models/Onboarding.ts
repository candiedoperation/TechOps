import { Schema, model } from "mongoose";

export interface OnboardingStep {
    id: string;
    title: string;
    body: string;
    url?: string;
}

export interface OnboardingGuide {
    title: string;
    steps: OnboardingStep[];
}

interface TemplateRecord {
    teamPk: string;
    version: number;
    draft: OnboardingGuide;
    published?: OnboardingGuide & { revision: number };
    updatedBy: number;
}

interface AssignmentRecord {
    userPk: number;
    scope: string;
    revision: number;
    title: string;
    steps: OnboardingStep[];
    completedStepIds: string[];
}

const stepSchema = new Schema<OnboardingStep>(
    {
        id: { type: String, required: true },
        title: { type: String, required: true },
        body: { type: String, required: true },
        url: String,
    },
    { _id: false },
);
const guideSchema = new Schema<OnboardingGuide>(
    {
        title: { type: String, required: true },
        steps: { type: [stepSchema], required: true },
    },
    { _id: false },
);
const publishedSchema = new Schema<OnboardingGuide & { revision: number }>(
    {
        title: { type: String, required: true },
        steps: { type: [stepSchema], required: true },
        revision: { type: Number, required: true },
    },
    { _id: false },
);

export const OnboardingTemplate = model<TemplateRecord>(
    "OnboardingTemplate",
    new Schema<TemplateRecord>(
        {
            teamPk: { type: String, required: true, unique: true },
            version: { type: Number, required: true, default: 0 },
            draft: { type: guideSchema, required: true },
            published: publishedSchema,
            updatedBy: { type: Number, required: true },
        },
        { timestamps: true },
    ),
);

const assignmentSchema = new Schema<AssignmentRecord>(
    {
        userPk: { type: Number, required: true, index: true },
        scope: { type: String, required: true },
        revision: { type: Number, required: true },
        title: { type: String, required: true },
        steps: { type: [stepSchema], required: true },
        completedStepIds: { type: [String], default: [] },
    },
    { timestamps: true },
);
assignmentSchema.index({ userPk: 1, scope: 1 }, { unique: true });
export const OnboardingAssignment = model<AssignmentRecord>(
    "OnboardingAssignment",
    assignmentSchema,
);

/** Durable enrollment survives an Authentik failure and is reconciled on login.
 * New accounts use the invite ID until their stable user PK is known. */
interface EnrollmentRecord {
    key: string;
    userPk?: number;
    email?: string;
    groupPk: string;
    includeClub: boolean;
}
export const OnboardingEnrollment = model<EnrollmentRecord>(
    "OnboardingEnrollment",
    new Schema<EnrollmentRecord>(
        {
            key: { type: String, required: true, unique: true },
            userPk: { type: Number, index: true },
            email: { type: String, index: true },
            groupPk: { type: String, required: true },
            includeClub: { type: Boolean, required: true },
        },
        { timestamps: true },
    ),
);
