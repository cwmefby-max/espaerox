import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'package:myapp/main.dart';
import 'package:myapp/mqtt_service.dart';

void main() {
  testWidgets('GemparaApp renders dashboard smoke test', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      ChangeNotifierProvider(
        create: (_) => MQTTService(),
        child: const GemparaApp(),
      ),
    );

    expect(find.text('Fuel Level'), findsOneWidget);
  });
}
