import 'package:flutter_test/flutter_test.dart';
import 'package:dublite/main.dart';

void main() {
  testWidgets('DubLite native home renders', (tester) async {
    await tester.pumpWidget(const DubLiteApp());
    await tester.pump();
    expect(find.text('Native AI dubbing studio'), findsOneWidget);
    expect(find.text('Choose audio or video'), findsOneWidget);
  });
}
