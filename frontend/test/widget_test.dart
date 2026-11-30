import 'package:flutter_test/flutter_test.dart';
import 'package:routesnord/main.dart';

void main() {
  testWidgets('RoutesNord affiche son écran principal', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(const RoutesNordApp());
    await tester.pump();

    expect(find.text('RoutesNord'), findsOneWidget);
    expect(find.text('Planifier un trajet'), findsOneWidget);
  });
}
