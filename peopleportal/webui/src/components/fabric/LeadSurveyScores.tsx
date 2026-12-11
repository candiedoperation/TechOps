import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { PEOPLEPORTAL_SERVER_ENDPOINT } from "@/commons/config";

interface LeadSurveyReport {
    projectPk: string;
    rateeRole: "tech_lead" | "project_lead";
    overallScore: number | null;
    change: number | null;
    months: {
        month: string;
        score: number | null;
        submissionCount: number;
        criteria: { key: string; text: string; score: number | null; reviewerCount: number }[];
    }[];
}

function currentSemester() {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York", month: "numeric", year: "numeric",
    }).formatToParts(new Date());
    const month = Number(parts.find(part => part.type === "month")?.value);
    const year = parts.find(part => part.type === "year")?.value;
    return `${month <= 6 ? "SPRING" : "FALL"}-${year}`;
}

function formatScore(score: number | null) {
    return score === null ? "No data" : score.toFixed(2);
}

export function LeadSurveyScores({ leadPk, viewerPk, projectNames }: {
    leadPk: string;
    viewerPk: number;
    projectNames: ReadonlyMap<string, string>;
}) {
    const [semester, setSemester] = useState(currentSemester);
    const { data, isPending, isError } = useQuery({
        queryKey: ["lead-survey-scores", viewerPk, leadPk, semester],
        enabled: /^(FALL|SPRING)-\d{4}$/.test(semester),
        queryFn: async ({ signal }): Promise<{ reports: LeadSurveyReport[] }> => {
            const response = await fetch(
                `${PEOPLEPORTAL_SERVER_ENDPOINT}/api/surveys/leads/${encodeURIComponent(leadPk)}/scores?semester=${encodeURIComponent(semester)}`,
                { signal },
            );
            if (!response.ok) throw new Error("Could not load survey scores.");
            return response.json();
        },
    });

    return (
        <section aria-label="Lead survey scores" className="rounded-lg border p-4 space-y-4">
            <h2 className="text-lg font-semibold">Lead survey scores</h2>
            <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
                event.preventDefault();
                setSemester(String(new FormData(event.currentTarget).get("semester")).trim().toUpperCase());
            }}>
                <label className="grid gap-1 text-sm">
                    Semester (FALL-YYYY or SPRING-YYYY)
                    <input name="semester" defaultValue={semester} required pattern="([Ff][Aa][Ll][Ll]|[Ss][Pp][Rr][Ii][Nn][Gg])-[0-9]{4}"
                        className="rounded-md border bg-background px-3 py-1.5" />
                </label>
                <button className="rounded-md border px-3 py-1.5 text-sm" type="submit">View scores</button>
            </form>
            {isPending && <p role="status">Loading survey scores…</p>}
            {isError && <p role="alert">Could not load survey scores.</p>}
            {data?.reports.length === 0 && <p>No lead surveys assigned for {semester}.</p>}
            {data?.reports.map(report => (
                <div key={JSON.stringify([report.projectPk, report.rateeRole])} className="space-y-2">
                    <h3 className="font-semibold">
                        {projectNames.get(report.projectPk) ?? `Project ${report.projectPk}`}
                        {" · "}{report.rateeRole === "tech_lead" ? "Technical lead" : "Project lead"}
                    </h3>
                    <p className="text-sm">
                        Overall score {formatScore(report.overallScore)}{report.overallScore !== null && " / 3"}
                        {" · Change "}{report.change !== null && report.change > 0 && "+"}{formatScore(report.change)}
                    </p>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead><tr>
                                <th scope="col" className="p-2">Month</th>
                                <th scope="col" className="p-2">Score (1–3)</th>
                                <th scope="col" className="p-2">Submissions</th>
                                <th scope="col" className="p-2">Criteria</th>
                            </tr></thead>
                            <tbody>
                                {report.months.map(month => (
                                    <tr key={month.month} className="border-t align-top">
                                        <th scope="row" className="p-2 font-medium">{month.month}</th>
                                        <td className="p-2">{formatScore(month.score)}</td>
                                        <td className="p-2">{month.submissionCount}</td>
                                        <td className="p-2">
                                            <details>
                                                <summary className="cursor-pointer">View breakdown</summary>
                                                <ul className="mt-2 space-y-2">
                                                    {month.criteria.map(criterion => (
                                                        <li key={criterion.key}>
                                                            {criterion.text}{" "}
                                                            <span className="font-medium">
                                                                {formatScore(criterion.score)} · {criterion.reviewerCount} valid ratings
                                                            </span>
                                                        </li>
                                                    ))}
                                                </ul>
                                            </details>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            ))}
        </section>
    );
}
