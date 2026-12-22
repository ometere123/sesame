import { solveAdmission, type AdmissionPuzzle, type AdmissionWork } from '@saesame/types';

/**
 * Runs a request, and when a busy service asks for proof of work, does it and repeats the request.
 * The client's own calls do this already; use it for requests you send yourself through the
 * transport: `send` throws an error that carries the `admission` field of the service's answer.
 */
export async function withAdmission<T>(send: (work?: AdmissionWork) => Promise<T>): Promise<T> {
  let work: AdmissionWork | undefined;
  for (let attempt = 0; ; attempt++) {
    try {
      return await send(work);
    } catch (error) {
      // Twice more at most: a slow mixnet can let one solution expire, not three.
      const puzzle = (error as { admission?: AdmissionPuzzle } | null)?.admission;
      if (!puzzle || attempt === 2) throw error;
      work = await solveAdmission(puzzle);
    }
  }
}
