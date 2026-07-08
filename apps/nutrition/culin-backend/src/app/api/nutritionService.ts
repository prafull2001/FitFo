import axios from "axios";

export const fetchNutritionData = async (query: string) => {
  try {
    const encodedQuery = encodeURIComponent(query);
    const usdaResponse = await axios.get(
      `https://api.nal.usda.gov/fdc/v1/foods/search?query=${encodedQuery}&api_key=${"d8jnmEh2Zjc7fKc80xhpAjpQOScn4dil1EN6lcYe"}`
    );
    const usdaData = usdaResponse.data.foods?.map((food: any) => ({
      name: food.description,
      calories: food.foodNutrients.find((n: any) => n.nutrientName === "Energy")?.value || "N/A",
      protein: food.foodNutrients.find((n: any) => n.nutrientName === "Protein")?.value || "N/A",
    }));

    const spoonacularResponse = await axios.get(
      `https://api.spoonacular.com/recipes/findByIngredients?ingredients=${encodedQuery}&number=3&apiKey=${"e803d89bef0744c180ced6fb61f9df5a"}`
    );
    const spoonacularData = spoonacularResponse.data.map((recipe: any) => ({
      title: recipe.title,
      image: recipe.image,
    }));


    return { usdaData, spoonacularData };
  } catch (error) {
    console.error("Error fetching nutrition data:", error);
    throw new Error("Failed to fetch nutrition data from external services.");
  }
};
