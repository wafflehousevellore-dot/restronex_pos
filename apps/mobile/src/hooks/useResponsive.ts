import { useWindowDimensions } from "react-native";

export function useResponsive() {
  const { width, height } = useWindowDimensions();
  const isTablet = width >= 768;
  const isSmallPhone = width < 375;
  const isLandscape = width > height;
  const gridColumns = width >= 1024 ? 4 : isTablet ? 3 : 2;

  return {
    width,
    height,
    isTablet,
    isSmallPhone,
    isLandscape,
    gridColumns,
  };
}
