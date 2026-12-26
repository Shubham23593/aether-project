import type { Request, Response } from "express";
import { z } from "zod";
import { getProjectById } from "../services/project.service.js";
import { askProjectDocuments } from "../services/rag.service.js";
import { RagConversation } from "../models/BackgroundJob.js";
import { HttpError } from "../utils/http-error.js";
import mongoose from "mongoose";

function param(req: Request, key: string) {
  const value = req.params[key];
  if (typeof value !== "string") throw new HttpError(400, `Invalid ${key}`);
  return value;
}

export async function ask(req: Request, res: Response) {
  if (!req.userId) throw new HttpError(401, "Sign in to continue");
  const projectId = param(req, "projectId");
  await getProjectById(projectId, req.userId);
  const body = z.object({
    question: z.string().trim().min(1).max(4000),
    conversationId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
    documentIds: z.array(z.string().regex(/^[a-f0-9]{24}$/i)).max(20).optional()
  }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, "Enter a valid question (up to 4,000 characters)");
  const authorization = req.headers.authorization;
  if (!authorization?.startsWith("Bearer ")) throw new HttpError(401, "Authentication token required");

  const result = await askProjectDocuments(projectId, body.data.question, authorization);

  // Persist Q&A conversation history safely per user & project.
  let conversation;
  if (body.data.conversationId) {
    conversation = await RagConversation.findOne({ _id: body.data.conversationId, projectId, userId: req.userId });
  }
  if (!conversation) {
    conversation = new RagConversation({
      projectId,
      userId: req.userId,
      title: body.data.question.slice(0, 60),
      documentIds: body.data.documentIds || [],
      messages: []
    });
  }
  conversation.messages.push(
    { role: "user", content: body.data.question, sources: [], createdAt: new Date() },
    { role: "assistant", content: result.answer as string, sources: result.sources as unknown[], createdAt: new Date() }
  );
  if (conversation.messages.length > 40) {
    conversation.messages = conversation.messages.slice(-40) as typeof conversation.messages;
  }
  await conversation.save();

  res.json({
    success: true,
    data: {
      ...result,
      conversationId: String(conversation._id)
    }
  });
}

export async function listConversations(req: Request, res: Response) {
  if (!req.userId) throw new HttpError(401, "Sign in to continue");
  const projectId = param(req, "projectId");
  await getProjectById(projectId, req.userId);
  const items = await RagConversation.find({ projectId, userId: req.userId })
    .sort({ updatedAt: -1 }).limit(20).lean();
  res.json({ success: true, data: items });
}

export async function deleteConversation(req: Request, res: Response) {
  if (!req.userId) throw new HttpError(401, "Sign in to continue");
  const projectId = param(req, "projectId");
  const conversationId = param(req, "conversationId");
  if (!mongoose.isValidObjectId(conversationId)) throw new HttpError(400, "Invalid conversation ID");
  await getProjectById(projectId, req.userId);
  await RagConversation.deleteOne({ _id: conversationId, projectId, userId: req.userId });
  res.json({ success: true, message: "Conversation cleared" });
}
