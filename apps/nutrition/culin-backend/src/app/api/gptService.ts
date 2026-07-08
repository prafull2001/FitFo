import OpenAI from "openai";

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

export const getGPTResponse = async (prompt: string, model: string) => {
  try {
    const gptResponse = await openai.chat.completions.create({
      model: model,
      messages: [{ role: "user", content: prompt }],
    });

    return gptResponse.choices[0]?.message?.content || "No response from AI.";
  } catch (error) {
    console.error("Error with GPT API:", error);
    return "Error fetching GPT response.";
  }
};
