import { describe, it, expect, beforeEach, vi } from 'vitest';
import { storiesRouter, isValidStoryShareSource } from './stories.js';
import * as db from '../db.js';

vi.mock('../db.js');

describe('Stories Router', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getUserStories', () => {
    it('should return user stories', async () => {
      const mockStories = [
        { id: 1, userId: 1, mediaUrl: 'http://example.com/story1.jpg' },
      ];
      
      vi.mocked(db.getStoriesByUserId).mockResolvedValue(mockStories as any);
      
      const caller = storiesRouter.createCaller({} as any);
      const result = await caller.getUserStories({ userId: 1 });
      
      expect(result).toEqual(mockStories);
      expect(db.getStoriesByUserId).toHaveBeenCalledWith(1);
    });
  });

  describe('createStory', () => {
    it('should create a story', async () => {
      const mockStory = {
        id: 1,
        userId: 1,
        mediaUrl: 'http://example.com/story.jpg',
        mediaType: 'image' as const,
      };
      
      vi.mocked(db.createStory).mockResolvedValue(mockStory as any);
      
      const caller = storiesRouter.createCaller({
        user: { id: 1 },
      } as any);
      
      const result = await caller.createStory({
        mediaUrl: 'http://example.com/story.jpg',
        mediaType: 'image',
        caption: 'My story',
      });
      
      expect(result).toEqual(mockStory);
      expect(db.createStory).toHaveBeenCalled();
    });
  });

  describe('viewStory', () => {
    it('should increment story views', async () => {
      vi.mocked(db.incrementStoryViews).mockResolvedValue();
      
      const caller = storiesRouter.createCaller({} as any);
      const result = await caller.viewStory({ storyId: 1 });
      
      expect(result).toEqual({ success: true });
      expect(db.incrementStoryViews).toHaveBeenCalledWith(1);
    });
  });
});

describe("Story sharing source validation", () => {
  it("accepts long-form videos and Shorts as shareable sources", () => {
    expect(isValidStoryShareSource("video", "video")).toBe(true);
    expect(isValidStoryShareSource("video", "reel")).toBe(true);
  });

  it("rejects unsupported image sharing through the source-aware flow", () => {
    expect(isValidStoryShareSource("image", "video")).toBe(false);
    expect(isValidStoryShareSource("image", "reel")).toBe(false);
  });
});
