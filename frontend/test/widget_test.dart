import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:routesnord/main.dart';

void main() {
  testWidgets('RoutesNord affiche son écran principal', (
    WidgetTester tester,
  ) async {
    tester.view.physicalSize = const Size(1400, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const RoutesNordApp());
    await tester.pump();

    expect(find.text('RoutesNord'), findsOneWidget);
    expect(find.text('Planifier un itinéraire'), findsOneWidget);
    expect(find.bySemanticsLabel('Logo RoutesNord'), findsOneWidget);
    expect(find.text('Administration'), findsOneWidget);
  });

  testWidgets('la navigation bureau ouvre la carte et les données', (
    WidgetTester tester,
  ) async {
    tester.view.physicalSize = const Size(1400, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const RoutesNordApp());
    await tester.pump();

    await tester.tap(find.text('Carte').first);
    await tester.pumpAndSettle(const Duration(milliseconds: 100));
    expect(
      find.text('Explorez le réseau et visualisez un itinéraire calculé.'),
      findsOneWidget,
    );

    await tester.tap(find.text('Données').first);
    await tester.pumpAndSettle(const Duration(milliseconds: 100));
    expect(
      find.text('Villes et routes chargées depuis les services RoutesNord.'),
      findsOneWidget,
    );

    await tester.tap(find.text('Administration').first);
    await tester.pumpAndSettle(const Duration(milliseconds: 100));
    expect(find.text('Administration du cache'), findsOneWidget);
  });

  testWidgets('le planificateur sélectionne et inverse les villes', (
    WidgetTester tester,
  ) async {
    tester.view.physicalSize = const Size(1400, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const RoutesNordApp());
    await tester.pump();

    await tester.tap(find.byKey(const ValueKey('departure-city')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Maroua').last);
    await tester.pumpAndSettle();

    await tester.tap(find.byTooltip('Inverser le départ et l’arrivée'));
    await tester.pumpAndSettle();

    expect(find.text('Garoua'), findsOneWidget);
    expect(find.text('Maroua'), findsOneWidget);
  });

  testWidgets('le thème bascule entre clair et sombre', (
    WidgetTester tester,
  ) async {
    tester.view.physicalSize = const Size(1400, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const RoutesNordApp());
    await tester.pump();

    expect(
      tester.widget<MaterialApp>(find.byType(MaterialApp)).themeMode,
      ThemeMode.light,
    );
    await tester.tap(find.byTooltip('Passer en mode sombre'));
    await tester.pumpAndSettle(const Duration(milliseconds: 100));
    expect(
      tester.widget<MaterialApp>(find.byType(MaterialApp)).themeMode,
      ThemeMode.dark,
    );
  });
}
