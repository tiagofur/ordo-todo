import { UseCase } from "../../shared/use-case";
import { Note } from "../model/note.entity";
import { NoteRepository } from "../provider/note.repository";

export interface CreateNoteInput {
  content: string;
  workspaceId: string;
  authorId: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  color?: string;
}

/** Thrown when the author is not a member of the target workspace. */
export class NoteMembershipError extends Error {}

export class CreateNoteUseCase implements UseCase<CreateNoteInput, Note> {
  constructor(private readonly repository: NoteRepository) {}

  async execute(input: CreateNoteInput): Promise<Note> {
    if (!input.workspaceId) {
      throw new Error("Workspace ID is required");
    }

    // Membership gate: without it any authenticated user could inject
    // sticky-note content into a foreign workspace's shared canvas
    // (the REST notes controller only has JwtAuthGuard). Mirrors
    // FindAllNotesUseCase.
    const member = await this.repository.findWorkspaceMember(
      input.workspaceId,
      input.authorId,
    );
    if (!member) {
      throw new NoteMembershipError(
        "You are not a member of this workspace"
      );
    }

    const note = Note.create({
      content: input.content,
      workspaceId: input.workspaceId,
      authorId: input.authorId,
      x: input.x !== undefined ? Math.round(input.x) : 100,
      y: input.y !== undefined ? Math.round(input.y) : 100,
      width: input.width !== undefined ? Math.round(input.width) : 300,
      height: input.height !== undefined ? Math.round(input.height) : 300,
      color: input.color ?? "#feff9c",
    });

    await this.repository.save(note);

    return note;
  }
}
