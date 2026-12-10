/**
 * EchoFrame — Built-in Real Bilibili Interview Instance (BV12WaZ69EWf)
 * & Synthetic Fallback Studio Demo
 */

window.EchoFrameDemo = (() => {
  const BILIBILI_JENSEN_CUES = [
    {
      start: 0.0,
      end: 3.2,
      speaker: "Host",
      en: "I had one other related question which is about distillation,",
      zh: "我还有一个相关问题，关于蒸馏，"
    },
    {
      start: 3.2,
      end: 6.1,
      speaker: "Host",
      en: "which is just the idea of whether you think, you know, where we are in the race,",
      zh: "就是你觉得我们现在在赛跑中处于什么位置，"
    },
    {
      start: 6.1,
      end: 9.6,
      speaker: "Host",
      en: "and if China can't distill from us, which some people think is stealing,",
      zh: "如果中国不能从我们这里蒸馏，有人觉得这是偷窃，"
    },
    {
      start: 9.6,
      end: 13.8,
      speaker: "Host",
      en: "and I know other people think distillation is not stealing. How do you think about that?",
      zh: "但也有人觉得蒸馏不是偷窃，你怎么看？"
    },
    {
      start: 13.8,
      end: 16.2,
      speaker: "Jensen Huang",
      en: "People distill my products every single day.",
      zh: "人们每天都在蒸馏我的产品。"
    },
    {
      start: 16.2,
      end: 19.4,
      speaker: "Jensen Huang",
      en: "They take it and they strip it down to its raw parts.",
      zh: "他们拿过去，拆解，拆到零件。"
    },
    {
      start: 19.4,
      end: 22.2,
      speaker: "Jensen Huang",
      en: "They test everything. That's called competition.",
      zh: "他们测试一切，这叫竞争。"
    },
    {
      start: 22.2,
      end: 25.2,
      speaker: "Host",
      en: "Do you think that's fair game? You think distillation is not robbery?",
      zh: "你觉得这公平吗？你觉得蒸馏不是偷窃？"
    },
    {
      start: 25.2,
      end: 27.9,
      speaker: "Jensen Huang",
      en: "That's called competition, okay?",
      zh: "这就叫竞争，懂吗？"
    },
    {
      start: 27.9,
      end: 31.8,
      speaker: "Jensen Huang",
      en: "Yeah, you're allowed to test somebody else's products all you want.",
      zh: "对，你有权测试别人的产品，随便测。"
    },
    {
      start: 31.8,
      end: 36.8,
      speaker: "Jensen Huang",
      en: "People strip our products down to, you know, down to nothing, down to bones.",
      zh: "人们把我们的产品拆解到干干净净，就剩骨头架子。"
    },
    {
      start: 36.8,
      end: 41.0,
      speaker: "Jensen Huang",
      en: "And I prefer they didn't. I really prefer they didn't.",
      zh: "我当然不乐意，真不乐意。"
    },
    {
      start: 41.0,
      end: 46.8,
      speaker: "Jensen Huang",
      en: "I really prefer that nobody learns from our products and we have the benefit of just cruising along.",
      zh: "真希望没人能从我们产品里学到东西，我们自己悠哉游哉、闷声发财多好。"
    },
    {
      start: 46.8,
      end: 49.8,
      speaker: "Jensen Huang",
      en: "But you know, frankly, competition makes everything better.",
      zh: "但说实话，竞争让一切变得更好。"
    },
    {
      start: 49.8,
      end: 55.6,
      speaker: "Jensen Huang",
      en: "And so I would, number one, if you don't like that, if you don't like people to use your products,",
      zh: "所以，第一，你要是不乐意被人这么搞，你要是不喜欢别人用你产品，"
    },
    {
      start: 55.6,
      end: 61.8,
      speaker: "Jensen Huang",
      en: "all you have to do, you know, know your customers, and disable the service to them.",
      zh: "你要做的就是认清自己的客户，然后停掉他们的服务。"
    },
    {
      start: 61.8,
      end: 66.8,
      speaker: "Jensen Huang",
      en: "And so I'm fairly certain if Netflix can solve this problem, you know,",
      zh: "我敢打赌，Netflix 都能解决这个问题，"
    },
    {
      start: 66.8,
      end: 71.6,
      speaker: "Jensen Huang",
      en: "and they know your customers and disable the service and don't give you access,",
      zh: "他们认得出你的客户，直接断服务，不让你用就是了，"
    },
    {
      start: 71.6,
      end: 74.0,
      speaker: "Jensen Huang",
      en: "you could probably do the same for AI.",
      zh: "AI 这边大概也能这么干。"
    }
  ];

  const STUDIO_DEMO_CUES = [
    {
      start: 0.0,
      end: 8.016,
      speaker: "Maya",
      role: "Host",
      en: "Welcome back, Daniel. Many learners watch hours of English interviews, yet still hit a listening plateau.",
      zh: "欢迎回来，Daniel。很多学习者看了好几个小时的英语访谈，却依然会遇到听力瓶颈期。"
    },
    {
      start: 8.366,
      end: 14.054,
      speaker: "Daniel",
      role: "Guest",
      en: "That happens because passive exposure creates an illusion of comprehension without true retention.",
      zh: "之所以会这样，是因为被动的泛听接触只会制造一种“听懂了”的错觉，却没有真正的记忆留存。"
    },
    {
      start: 14.404,
      end: 20.644,
      speaker: "Maya",
      role: "Host",
      en: "So when subtitles stay on the screen the entire time, they slowly turn into a visual crutch?",
      zh: "所以当字幕一直留在屏幕上时，它们就会慢慢变成一种视觉拐杖？"
    },
    {
      start: 20.994,
      end: 28.53,
      speaker: "Daniel",
      role: "Guest",
      en: "Precisely. Your brain takes the path of least friction, reading text instead of decoding authentic speech.",
      zh: "正是如此。大脑总会选择阻力最小的路径，去阅读文字，而不是解码地道真实的语音。"
    },
    {
      start: 28.88,
      end: 35.48,
      speaker: "Daniel",
      role: "Guest",
      en: "Real breakthrough begins with deliberate listening: isolating one short sentence and catching every subtle nuance.",
      zh: "真正的突破始于刻意精听：拆解出一句简短的话，去捕捉其中每一个微妙的细节差别。"
    },
    {
      start: 35.83,
      end: 43.822,
      speaker: "Maya",
      role: "Host",
      en: "I love that. Notice how speakers drop syllables and shift intonation during a spontaneous conversation.",
      zh: "我非常认同。在即兴自然的对话中，说话者常常会吞掉音节，并改变语调起伏。"
    }
  ];

  function buildBilibiliSampleProject() {
    const core = window.EchoFrameCore;
    const cues = BILIBILI_JENSEN_CUES.map((c, idx) => ({
      id: idx,
      start: c.start,
      end: c.end,
      speaker: c.speaker,
      en: c.en,
      zh: c.zh,
      words: core.computeWordTimings(c.en, c.start, c.end)
    }));

    return {
      title: "黄仁勋 CNBC 访谈：AI 蒸馏与竞争 (BV12WaZ69EWf)",
      duration: 74.0,
      isDemo: false,
      hasBurnedInSubs: true,
      videoObjectUrl: "./assets/BV12WaZ69EWf.mp4",
      cues
    };
  }

  function buildDemoProject() {
    const core = window.EchoFrameCore;
    const cues = STUDIO_DEMO_CUES.map((c, idx) => ({
      id: idx,
      start: c.start,
      end: c.end,
      speaker: c.speaker,
      role: c.role,
      en: c.en,
      zh: c.zh,
      words: core.computeWordTimings(c.en, c.start, c.end)
    }));

    return {
      title: "Deep Listening Studio Interview (内置双人精听示例)",
      duration: cues[cues.length - 1].end,
      isDemo: true,
      hasBurnedInSubs: false,
      demoAudioUrl: "./demo-audio.mp3",
      cues
    };
  }

  return { buildBilibiliSampleProject, buildDemoProject };
})();
