"""SQLAlchemy models mirroring Layer1's ingredient DB schema (read-only use).

Ported from `nutrition_engine/layers/layer1/layer1_app/db/models.py` — table
names/columns must stay in sync with that schema since this maps onto the
same physical database. Only the tables actually queried here are included
(no api_keys, retention_factors, cooking_methods — fitfo-planner never uses
cooking-method retention and doesn't touch Layer1's own auth table).
"""

from datetime import datetime
from typing import List, Optional

from sqlalchemy import Column, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.layer1_vendored.db import Base


class Ingredient(Base):
    __tablename__ = "ingredients"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    category: Mapped[Optional[str]] = mapped_column(String(100), nullable=True, index=True)
    density_g_per_ml: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    synonyms: Mapped[List["IngredientSynonym"]] = relationship("IngredientSynonym", back_populates="ingredient")
    usda_foods: Mapped[List["USDAFood"]] = relationship("USDAFood", back_populates="ingredient")


class IngredientSynonym(Base):
    __tablename__ = "ingredient_synonyms"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    ingredient_id: Mapped[int] = mapped_column(Integer, ForeignKey("ingredients.id"), nullable=False)
    synonym: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    confidence: Mapped[float] = mapped_column(Float, default=1.0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    ingredient: Mapped["Ingredient"] = relationship("Ingredient", back_populates="synonyms")

    __table_args__ = (UniqueConstraint("ingredient_id", "synonym", name="uix_ingredient_synonym"),)


class USDAFood(Base):
    __tablename__ = "usda_foods"

    fdc_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    data_type: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    cooking_state: Mapped[Optional[str]] = mapped_column(String(50), nullable=True, index=True)
    ingredient_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("ingredients.id"), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    ingredient: Mapped[Optional["Ingredient"]] = relationship("Ingredient", back_populates="usda_foods")
    nutrients: Mapped[List["FoodNutrient"]] = relationship("FoodNutrient", back_populates="food")


class Nutrient(Base):
    __tablename__ = "nutrients"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    unit: Mapped[str] = mapped_column(String(20), nullable=False)
    nutrient_number: Mapped[Optional[str]] = mapped_column(String(10), unique=True, index=True)
    rank: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)


class FoodNutrient(Base):
    __tablename__ = "food_nutrients"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    fdc_id: Mapped[int] = mapped_column(Integer, ForeignKey("usda_foods.fdc_id"), nullable=False)
    nutrient_id: Mapped[int] = mapped_column(Integer, ForeignKey("nutrients.id"), nullable=False)
    amount_per_100g: Mapped[float] = mapped_column(Float, nullable=False)

    food: Mapped["USDAFood"] = relationship("USDAFood", back_populates="nutrients")
    nutrient: Mapped["Nutrient"] = relationship("Nutrient")

    __table_args__ = (UniqueConstraint("fdc_id", "nutrient_id", name="uix_food_nutrient"),)


class UnitConversion(Base):
    __tablename__ = "unit_conversions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    ingredient_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("ingredients.id"), nullable=True, index=True)
    unit: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    grams: Mapped[float] = mapped_column(Float, nullable=False)
