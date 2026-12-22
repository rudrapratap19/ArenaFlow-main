import 'package:flutter/material.dart';

class AppColors {
  // Primary Colors - Option B: Burnt Terracotta / Arena Red
  static const Color primary = Color(0xFFC84B31);
  static const Color primaryDark = Color(0xFFA63822);
  static const Color primaryLight = Color(0xFFE06D53);
  static const Color primaryVeryLight = Color(0xFFF8E5DF);

  // Accent Colors - Warm Sand & Amber
  static const Color accent = Color(0xFFD97706);
  static const Color accentDark = Color(0xFFB45309);
  static const Color accentLight = Color(0xFFF59E0B);

  // Sports Colors - Warm Harmonious Palette
  static const Color footballColor = Color(0xFF2A7B6F); // Deep Sage Teal
  static const Color cricketColor = Color(0xFFC84B31); // Arena Terracotta
  static const Color basketballColor = Color(0xFFD97706); // Warm Amber
  static const Color volleyballColor = Color(0xFF9D3C5C); // Warm Plum Crimson

  // Status Colors - Clear States
  static const Color statusScheduled = Color(0xFFD97706); // Amber
  static const Color statusLive = Color(0xFF2A7B6F); // Deep Sage Green
  static const Color statusCompleted = Color(0xFF7C5C54); // Warm Taupe
  static const Color statusCancelled = Color(0xFFB91C1C); // Deep Red

  // Position Colors - Warm Palette
  static const Color positionForward = Color(0xFFC84B31); // Terracotta
  static const Color positionMidfielder = Color(0xFF9D3C5C); // Plum
  static const Color positionDefender = Color(0xFF2A7B6F); // Sage Teal
  static const Color positionGoalkeeper = Color(0xFFD97706); // Amber

  // Background Colors - Warm Light & Warm Obsidian Dark
  static const Color background = Color(0xFFFAF6F2); // Soft warm off-white
  static const Color surface = Colors.white;
  static const Color cardBackground = Colors.white;
  static const Color surfaceLight = Color(0xFFF2ECE6);
  static const Color darkBackground = Color(0xFF12100F); // Warm obsidian black
  static const Color darkSurface = Color(0xFF1E1918); // Deep charcoal
  static const Color darkSurfaceHigh = Color(0xFF28211F);
  static const Color sandContainer = Color(0xFFF5E6D3);
  static const Color sandOnContainer = Color(0xFF3D2512);
  static const Color darkAmberContainer = Color(0xFF3A2A1A);
  static const Color darkAmberOnContainer = Color(0xFFF5DEC3);

  // Text Colors - Warm Accessible Contrast
  static const Color textPrimary = Color(0xFF1C1513);
  static const Color textSecondary = Color(0xFF6B5E58);
  static const Color textTertiary = Color(0xFF948781);
  static const Color textHint = Color(0xFFBCACA4);
  static const Color textWhite = Colors.white;

  // UI Colors - Semantic
  static const Color success = Color(0xFF2A7B6F);
  static const Color error = Color(0xFFB91C1C);
  static const Color errorDark = Color(0xFFF87171);
  static const Color warning = Color(0xFFD97706);
  static const Color info = Color(0xFFB45309);

  // Gradient Colors
  static List<Color> primaryGradient = [
    const Color(0xFFD45B3E),
    const Color(0xFF9E341F),
  ];

  static List<Color> footballGradient = [
    const Color(0xFF369183),
    const Color(0xFF1F6157),
  ];

  static List<Color> cricketGradient = [
    const Color(0xFFD45B3E),
    const Color(0xFF9E341F),
  ];

  static List<Color> basketballGradient = [
    const Color(0xFFF59E0B),
    const Color(0xFFB45309),
  ];

  static List<Color> volleyballGradient = [
    const Color(0xFFB5496B),
    const Color(0xFF832D49),
  ];

  // Overlay Colors
  static const Color overlay = Color(0x4D000000);
  static const Color overlayLight = Color(0x1A000000);
  static const Color overlayDark = Color(0x80000000);

  // Border Colors
  static const Color border = Color(0xFFE5DBD1);
  static const Color borderDark = Color(0xFF3A302D);

  // Shadow Colors
  static const Color shadow = Color(0x1A1C1513);
  static const Color shadowDark = Color(0x40000000);

  // Legacy aliases used by older widgets
  static const Color scheduledOrange = Color(0xFFD97706);
  static const Color liveGreen = Color(0xFF2A7B6F);
  static const Color completedGrey = Color(0xFF8C7E77);
}
